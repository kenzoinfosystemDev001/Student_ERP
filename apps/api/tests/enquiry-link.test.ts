import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { createPool, withTenantTransaction } from "@erp/database";
import type { Server } from "node:http";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAppModule } from "../src/app.module.js";
import { startTestDatabase, type TestDatabase } from "../../../packages/database/tests/harness.js";
import {
  addDomain,
  appPoolFor,
  provisionActive,
  seedApplication,
  signedInUser,
  testEnv,
} from "./support.js";

/**
 * An application can start from an enquiry. The applicant details come from the enquiry when they
 * are not given, the enquiry becomes converted, and an enquiry for another session or one closed as
 * lost is refused.
 */

const HOST = "enquiry-link.test";

let db: TestDatabase;
let migrator: pg.Pool;
let platform: pg.Pool;
let appPool: pg.Pool;
let app: INestApplication;
let sessionId: string;
let otherSessionId: string;
let offeringIds: string[] = [];
const cookies: Record<string, string> = {};

function server(): Server {
  return app.getHttpServer() as Server;
}

async function enquire(body: Record<string, unknown>): Promise<string> {
  const res = await request(server())
    .post("/v1/admissions/enquiries")
    .set("Host", HOST)
    .set("Cookie", cookies.admin ?? "")
    .set("X-ERP-Request", "1")
    .send(body);
  if (res.status !== 201) throw new Error(`enquiry setup failed: ${String(res.status)}`);
  return (res.body as { id: string }).id;
}

async function start(body: Record<string, unknown>) {
  return request(server())
    .post("/v1/admissions/applications")
    .set("Host", HOST)
    .set("Cookie", cookies.admin ?? "")
    .set("X-ERP-Request", "1")
    .send({ admission_session_id: sessionId, offering_ids: offeringIds, ...body });
}

async function enquiryStatus(id: string): Promise<string> {
  const rows = await withTenantTransaction(appPool, tenant, async (tx) =>
    tx.query<{ status: string }>("SELECT status FROM admission_enquiries WHERE id = $1", [id]),
  );
  return rows.rows[0]?.status ?? "";
}

let tenant: string;

beforeAll(async () => {
  db = await startTestDatabase();
  migrator = createPool(db.migratorUrl, 2);
  platform = createPool(db.platformUrl, 2);
  appPool = appPoolFor(db.appUrl);

  tenant = await provisionActive(platform, "link-main", "Link Institute");
  await addDomain(appPool, tenant, HOST);
  await withTenantTransaction(appPool, tenant, async (tx) => {
    await tx.query("INSERT INTO campuses (tenant_id, code, name) VALUES ($1,'MAIN','Main')", [
      tenant,
    ]);
    await tx.query(
      `INSERT INTO departments (tenant_id, campus_id, code, name)
       SELECT $1, c.id, 'CSE', 'Computer science' FROM campuses c WHERE c.tenant_id = $1 AND c.code = 'MAIN'`,
      [tenant],
    );
  });
  sessionId = (await seedApplication(appPool, tenant)).sessionId;
  otherSessionId = (await seedApplication(appPool, tenant)).sessionId;

  cookies.admin = (
    await signedInUser(migrator, appPool, tenant, "admin@link.test", "institution_admin")
  ).cookie;

  const moduleRef = await Test.createTestingModule({
    imports: [createAppModule(testEnv(db.appUrl), { auth: null })],
  }).compile();
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- Nest option bag, documented form
  app = moduleRef.createNestApplication({ logger: ["error"] });
  await app.init();

  const offering = await request(server())
    .post(`/v1/admissions/sessions/${sessionId}/offerings`)
    .set("Host", HOST)
    .set("Cookie", cookies.admin ?? "")
    .set("X-ERP-Request", "1")
    .send({
      campus_code: "MAIN",
      department_code: "CSE",
      code: "BSC-CS",
      name: "B.Sc. CS",
      seats_total: 60,
      status: "open",
    });
  offeringIds = [(offering.body as { id: string }).id];
});

afterAll(async () => {
  await app?.close();
  await appPool?.end();
  await platform?.end();
  await migrator?.end();
  await db?.stop();
});

describe("starting an application from an enquiry", () => {
  it("fills the applicant from the enquiry and marks the enquiry converted", async () => {
    const enquiryId = await enquire({
      first_name: "Kavya",
      last_name: "Nair",
      email: "kavya.nair@example.test",
      mobile: "+91 98111 22233",
      source: "website",
    });

    const res = await start({ enquiry_id: enquiryId });
    expect(res.status).toBe(201);
    expect((res.body as { status: string }).status).toBe("DRAFT");
    expect(await enquiryStatus(enquiryId)).toBe("converted");

    const applicant = await withTenantTransaction(appPool, tenant, async (tx) =>
      tx.query<{ first_name: string; email: string; mobile: string }>(
        "SELECT p.first_name, p.email, p.mobile FROM applicants p WHERE p.email = $1",
        ["kavya.nair@example.test"],
      ),
    );
    expect(applicant.rows[0]?.first_name).toBe("Kavya");
    expect(applicant.rows[0]?.mobile).toBe("+919811122233");
  });

  it("uses the names given in the request over the enquiry's", async () => {
    const enquiryId = await enquire({
      first_name: "Ravi",
      last_name: "Kumar",
      email: "ravi.kumar@example.test",
      source: "walk_in",
    });
    const res = await start({ enquiry_id: enquiryId, first_name: "Ravindra", last_name: "Kumar" });
    expect(res.status).toBe(201);
    const applicant = await withTenantTransaction(appPool, tenant, async (tx) =>
      tx.query<{ first_name: string }>("SELECT first_name FROM applicants WHERE email = $1", [
        "ravi.kumar@example.test",
      ]),
    );
    expect(applicant.rows[0]?.first_name).toBe("Ravindra");
  });

  it("refuses an enquiry that belongs to another admission session", async () => {
    const enquiryId = await enquire({
      first_name: "Other",
      last_name: "Session",
      email: "other.session@example.test",
      source: "website",
      admission_session_id: otherSessionId,
    });
    const res = await start({ enquiry_id: enquiryId });
    expect(res.status).toBe(422);
    expect(await enquiryStatus(enquiryId)).toBe("new");
  });

  it("refuses an enquiry closed as lost", async () => {
    const enquiryId = await enquire({
      first_name: "Lost",
      last_name: "Lead",
      email: "lost.lead@example.test",
      source: "referral",
    });
    await request(server())
      .patch(`/v1/admissions/enquiries/${enquiryId}`)
      .set("Host", HOST)
      .set("Cookie", cookies.admin ?? "")
      .set("X-ERP-Request", "1")
      .send({ status: "lost" });
    const res = await start({ enquiry_id: enquiryId });
    expect(res.status).toBe(422);
  });

  it("refuses an enquiry id that does not exist", async () => {
    const res = await start({
      enquiry_id: crypto.randomUUID(),
      first_name: "No",
      last_name: "Enquiry",
      email: "no.enquiry@example.test",
    });
    expect(res.status).toBe(404);
  });

  it("still requires names and an email when no enquiry is given", async () => {
    const res = await start({ first_name: "Solo", email: "solo@example.test" });
    expect(res.status).toBe(400);
  });
});
