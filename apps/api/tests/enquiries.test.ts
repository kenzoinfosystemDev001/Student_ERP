import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { createPool, withTenantTransaction } from "@erp/database";
import type { Server } from "node:http";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAppModule } from "../src/app.module.js";
import { startTestDatabase, type TestDatabase } from "../../../packages/database/tests/harness.js";
import { addDomain, appPoolFor, provisionActive, signedInUser, testEnv } from "./support.js";

/**
 * Enquiries and leads over HTTP: reads need enquiry_read, writes need enquiry_manage plus the
 * X-ERP-Request header. Tenants never see each other's enquiries.
 */

const HOST = "enquiry.test";
const OTHER_HOST = "enquiry-other.test";

let db: TestDatabase;
let migrator: pg.Pool;
let platform: pg.Pool;
let appPool: pg.Pool;
let app: INestApplication;
let tenant: string;
let otherTenant: string;
const cookies: Record<string, string> = {};
let adminId: string;

function session(role: string): string {
  const cookie = cookies[role];
  if (cookie === undefined) throw new Error(`no session for ${role}`);
  return cookie;
}

function server(): Server {
  return app.getHttpServer() as Server;
}

const walkIn = {
  first_name: "Asha",
  last_name: "Rao",
  mobile: "+91 98765 43210",
  source: "walk_in",
  internal_notes: "Asked about hostel",
};

beforeAll(async () => {
  db = await startTestDatabase();
  migrator = createPool(db.migratorUrl, 2);
  platform = createPool(db.platformUrl, 2);
  appPool = appPoolFor(db.appUrl);

  tenant = await provisionActive(platform, "enquiry-main", "Enquiry Institute");
  otherTenant = await provisionActive(platform, "enquiry-other", "Other Enquiry Institute");
  await addDomain(appPool, tenant, HOST);
  await addDomain(appPool, otherTenant, OTHER_HOST);

  const admin = await signedInUser(
    migrator,
    appPool,
    tenant,
    "admin@enquiry.test",
    "institution_admin",
  );
  adminId = admin.userId;
  cookies.admin = admin.cookie;
  cookies.staff = (
    await signedInUser(migrator, appPool, tenant, "staff@enquiry.test", "staff_viewer")
  ).cookie;
  cookies.outsider = (
    await signedInUser(
      migrator,
      appPool,
      otherTenant,
      "admin@other-enquiry.test",
      "institution_admin",
    )
  ).cookie;

  const moduleRef = await Test.createTestingModule({
    imports: [createAppModule(testEnv(db.appUrl), { auth: null })],
  }).compile();
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- Nest option bag, documented form
  app = moduleRef.createNestApplication({ logger: ["error"] });
  await app.init();
});

afterAll(async () => {
  await app?.close();
  await appPool?.end();
  await platform?.end();
  await migrator?.end();
  await db?.stop();
});

describe("enquiries: access", () => {
  it("refuses the list without a session", async () => {
    const res = await request(server()).get("/v1/admissions/enquiries").set("Host", HOST);
    expect(res.status).toBe(401);
  });

  it("lets a staff viewer read but not create", async () => {
    const list = await request(server())
      .get("/v1/admissions/enquiries")
      .set("Host", HOST)
      .set("Cookie", session("staff"));
    expect(list.status).toBe(200);

    const create = await request(server())
      .post("/v1/admissions/enquiries")
      .set("Host", HOST)
      .set("Cookie", session("staff"))
      .set("X-ERP-Request", "1")
      .send(walkIn);
    expect(create.status).toBe(403);
  });

  it("refuses a create without the request header", async () => {
    const res = await request(server())
      .post("/v1/admissions/enquiries")
      .set("Host", HOST)
      .set("Cookie", session("admin"))
      .send(walkIn);
    expect(res.status).toBe(403);
  });
});

describe("enquiries: create and validate", () => {
  it("records a walk-in enquiry and audits the change", async () => {
    const res = await request(server())
      .post("/v1/admissions/enquiries")
      .set("Host", HOST)
      .set("Cookie", session("admin"))
      .set("X-ERP-Request", "1")
      .send(walkIn);
    expect(res.status).toBe(201);
    expect((res.body as { status: string }).status).toBe("new");

    const audit = await withTenantTransaction(appPool, tenant, async (tx) =>
      tx.query<{ actor_user_id: string }>(
        "SELECT actor_user_id FROM institution_audit_events WHERE action = 'admissions.enquiry_created' AND target_id = $1",
        [(res.body as { id: string }).id],
      ),
    );
    expect(audit.rows[0]?.actor_user_id).toBe(adminId);
  });

  it("needs an email or a mobile number", async () => {
    const res = await request(server())
      .post("/v1/admissions/enquiries")
      .set("Host", HOST)
      .set("Cookie", session("admin"))
      .set("X-ERP-Request", "1")
      .send({ first_name: "No", last_name: "Contact", source: "website" });
    expect(res.status).toBe(400);
  });

  it("rejects an unknown source, a bad email, and a bad mobile", async () => {
    const base = { first_name: "Bad", last_name: "Input", mobile: "9876543210" };
    const cases = [
      { ...base, source: "billboard" },
      { ...base, source: "website", email: "not-an-email", mobile: undefined },
      { ...base, source: "website", mobile: "call me" },
    ];
    for (const body of cases) {
      const res = await request(server())
        .post("/v1/admissions/enquiries")
        .set("Host", HOST)
        .set("Cookie", session("admin"))
        .set("X-ERP-Request", "1")
        .send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });
});

describe("enquiries: list and update", () => {
  let enquiryId: string;

  beforeAll(async () => {
    const res = await request(server())
      .post("/v1/admissions/enquiries")
      .set("Host", HOST)
      .set("Cookie", session("admin"))
      .set("X-ERP-Request", "1")
      .send({ ...walkIn, first_name: "Vikram", email: "vikram@example.test", source: "website" });
    enquiryId = (res.body as { id: string }).id;
  });

  it("lists enquiries, newest first, with paging", async () => {
    const res = await request(server())
      .get("/v1/admissions/enquiries?limit=1&offset=0")
      .set("Host", HOST)
      .set("Cookie", session("staff"));
    expect(res.status).toBe(200);
    const body = res.body as { items: unknown[]; total: number; limit: number };
    expect(body.items).toHaveLength(1);
    expect(body.total).toBeGreaterThanOrEqual(2);
    expect(body.limit).toBe(1);
  });

  it("filters by status and rejects an unknown status", async () => {
    const ok = await request(server())
      .get("/v1/admissions/enquiries?status=new")
      .set("Host", HOST)
      .set("Cookie", session("staff"));
    expect(ok.status).toBe(200);
    const items = (ok.body as { items: Array<{ status: string }> }).items;
    expect(items.every((item) => item.status === "new")).toBe(true);

    const bad = await request(server())
      .get("/v1/admissions/enquiries?status=sleeping")
      .set("Host", HOST)
      .set("Cookie", session("staff"));
    expect(bad.status).toBe(400);
  });

  it("updates status, follow-up date, counsellor and notes", async () => {
    const res = await request(server())
      .patch(`/v1/admissions/enquiries/${enquiryId}`)
      .set("Host", HOST)
      .set("Cookie", session("admin"))
      .set("X-ERP-Request", "1")
      .send({
        status: "contacted",
        follow_up_on: "2026-12-30",
        counsellor_membership_id: null,
        internal_notes: "Called, will visit campus",
      });
    expect(res.status).toBe(200);
    expect((res.body as { status: string }).status).toBe("contacted");

    const list = await request(server())
      .get("/v1/admissions/enquiries?status=contacted")
      .set("Host", HOST)
      .set("Cookie", session("staff"));
    const row = (
      list.body as { items: Array<{ id: string; follow_up_on: string; internal_notes: string }> }
    ).items.find((item) => item.id === enquiryId);
    expect(row?.follow_up_on).toBe("2026-12-30");
    expect(row?.internal_notes).toBe("Called, will visit campus");
  });

  it("refuses an empty update, a bad id, and an unknown status", async () => {
    const empty = await request(server())
      .patch(`/v1/admissions/enquiries/${enquiryId}`)
      .set("Host", HOST)
      .set("Cookie", session("admin"))
      .set("X-ERP-Request", "1")
      .send({});
    expect(empty.status).toBe(400);

    const badId = await request(server())
      .patch("/v1/admissions/enquiries/not-a-uuid")
      .set("Host", HOST)
      .set("Cookie", session("admin"))
      .set("X-ERP-Request", "1")
      .send({ status: "lost" });
    expect(badId.status).toBe(400);

    const badStatus = await request(server())
      .patch(`/v1/admissions/enquiries/${enquiryId}`)
      .set("Host", HOST)
      .set("Cookie", session("admin"))
      .set("X-ERP-Request", "1")
      .send({ status: "sleeping" });
    expect(badStatus.status).toBe(400);
  });

  it("keeps each institution's enquiries separate", async () => {
    const list = await request(server())
      .get("/v1/admissions/enquiries")
      .set("Host", OTHER_HOST)
      .set("Cookie", session("outsider"));
    expect(list.status).toBe(200);
    expect((list.body as { total: number }).total).toBe(0);

    const patch = await request(server())
      .patch(`/v1/admissions/enquiries/${enquiryId}`)
      .set("Host", OTHER_HOST)
      .set("Cookie", session("outsider"))
      .set("X-ERP-Request", "1")
      .send({ status: "lost" });
    expect(patch.status).toBe(404);
  });
});
