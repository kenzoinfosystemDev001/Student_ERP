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
  type SeededApplication,
} from "./support.js";

/**
 * Role-based access over HTTP. Each role gets only what its permissions allow. Writes need the
 * X-ERP-Request header, validate their input, and record who made the change.
 */

const HOST = "rbac.test";
const OTHER_HOST = "rbac-other.test";

let db: TestDatabase;
let migrator: pg.Pool;
let platform: pg.Pool;
let appPool: pg.Pool;
let app: INestApplication;
let tenant: string;
let otherTenant: string;
let seeded: SeededApplication;
let otherSeeded: SeededApplication;
let cookies: Record<string, string> = {};
let userIds: Record<string, string>;

function session(role: string): string {
  const cookie = cookies[role];
  if (cookie === undefined) throw new Error(`no session for ${role}`);
  return cookie;
}

function server(): Server {
  return app.getHttpServer() as Server;
}

const roles = ["institution_admin", "admission_officer", "registrar", "staff_viewer"] as const;

beforeAll(async () => {
  db = await startTestDatabase();
  migrator = createPool(db.migratorUrl, 2);
  platform = createPool(db.platformUrl, 2);
  appPool = appPoolFor(db.appUrl);

  tenant = await provisionActive(platform, "rbac-main", "RBAC Institute");
  otherTenant = await provisionActive(platform, "rbac-other", "Other Institute");
  await addDomain(appPool, tenant, HOST);
  await addDomain(appPool, otherTenant, OTHER_HOST);
  seeded = await seedApplication(appPool, tenant);
  otherSeeded = await seedApplication(appPool, otherTenant);

  cookies = {};
  userIds = {};
  for (const role of roles) {
    const user = await signedInUser(migrator, appPool, tenant, `${role}@rbac.test`, role);
    cookies[role] = user.cookie;
    userIds[role] = user.userId;
  }
  const outsider = await signedInUser(
    migrator,
    appPool,
    otherTenant,
    "admin@other.test",
    "institution_admin",
  );
  cookies.otherAdmin = outsider.cookie;

  const moduleRef = await Test.createTestingModule({
    imports: [createAppModule(testEnv(db.appUrl))],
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

const sessionBody = {
  academic_year_code: "2026-27",
  code: "PG-2027",
  name: "Postgraduate 2027-28",
  currency: "INR",
  application_opens_on: "2027-03-01",
  application_closes_on: "2027-07-15",
};

describe("who can read what", () => {
  it("refuses every protected read without a session", async () => {
    for (const path of [
      "/v1/admissions/summary",
      "/v1/admissions/sessions",
      "/v1/admissions/applications",
      "/v1/students",
    ]) {
      const res = await request(server()).get(path).set("Host", HOST);
      expect(res.status, path).toBe(401);
    }
  });

  it("lets the administrator read every area, including students", async () => {
    const summary = await request(server())
      .get("/v1/admissions/summary")
      .set("Host", HOST)
      .set("Cookie", session("institution_admin"));
    expect(summary.status).toBe(200);
    expect(summary.body).toHaveProperty("students");
    expect(summary.body).toHaveProperty("sessions");
    const students = await request(server())
      .get("/v1/students")
      .set("Host", HOST)
      .set("Cookie", session("institution_admin"));
    expect(students.status).toBe(200);
  });

  it("hides the student section of the summary from a role without student access", async () => {
    const res = await request(server())
      .get("/v1/admissions/summary")
      .set("Host", HOST)
      .set("Cookie", session("admission_officer"));
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty("applications");
    expect(res.body).not.toHaveProperty("students");
  });

  it("refuses the student list to a role without student access", async () => {
    const res = await request(server())
      .get("/v1/students")
      .set("Host", HOST)
      .set("Cookie", session("admission_officer"));
    expect(res.status).toBe(403);
  });

  it("lets a viewer read sessions and applications but not change them", async () => {
    const res = await request(server())
      .get("/v1/admissions/sessions")
      .set("Host", HOST)
      .set("Cookie", session("staff_viewer"));
    expect(res.status).toBe(200);
    const statuses = await request(server())
      .get("/v1/admissions/statuses")
      .set("Host", HOST)
      .set("Cookie", session("staff_viewer"));
    expect(statuses.status).toBe(200);
    expect((statuses.body as { items: unknown[] }).items.length).toBeGreaterThan(5);
  });
});

describe("creating an admission session", () => {
  it("refuses a write without the request header even for an administrator", async () => {
    const res = await request(server())
      .post("/v1/admissions/sessions")
      .set("Host", HOST)
      .set("Cookie", session("institution_admin"))
      .send({ ...sessionBody, code: "NOHDR-1" });
    expect(res.status).toBe(403);
  });

  it("refuses a write from a role without the session permission", async () => {
    const res = await request(server())
      .post("/v1/admissions/sessions")
      .set("Host", HOST)
      .set("Cookie", session("admission_officer"))
      .set("X-ERP-Request", "1")
      .send({ ...sessionBody, code: "OFFICER-1" });
    expect(res.status).toBe(403);
  });

  it("creates a draft session for an administrator and records the change", async () => {
    const res = await request(server())
      .post("/v1/admissions/sessions")
      .set("Host", HOST)
      .set("Cookie", session("institution_admin"))
      .set("X-ERP-Request", "1")
      .send(sessionBody);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ code: "PG-2027", status: "draft" });

    const audit = await withTenantTransaction(appPool, tenant, (tx) =>
      tx.query<{ actor_user_id: string }>(
        "SELECT actor_user_id FROM institution_audit_events WHERE action = 'admissions.session_created' AND target_id = $1",
        [(res.body as { id: string }).id],
      ),
    );
    expect(audit.rows[0]?.actor_user_id).toBe(userIds.institution_admin);
  });

  it("rejects a duplicate session code with a clear message", async () => {
    const res = await request(server())
      .post("/v1/admissions/sessions")
      .set("Host", HOST)
      .set("Cookie", session("institution_admin"))
      .set("X-ERP-Request", "1")
      .send(sessionBody);
    expect(res.status).toBe(422);
    expect((res.body as { message: string }).message).toBe(
      "a record with this code already exists",
    );
  });

  it("rejects malformed input before it reaches the database", async () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ["bad code", { ...sessionBody, code: "lower case" }],
      ["bad currency", { ...sessionBody, currency: "rupee" }],
      ["bad date", { ...sessionBody, application_opens_on: "2027-13-40" }],
      ["window reversed", { ...sessionBody, code: "REV-1", application_opens_on: "2027-08-01" }],
      ["missing name", { ...sessionBody, code: "NONAME", name: "" }],
    ];
    for (const [label, body] of cases) {
      const res = await request(server())
        .post("/v1/admissions/sessions")
        .set("Host", HOST)
        .set("Cookie", session("institution_admin"))
        .set("X-ERP-Request", "1")
        .send(body);
      expect(res.status, label).toBe(400);
    }
  });

  it("refuses an academic year that does not exist in this institution", async () => {
    const res = await request(server())
      .post("/v1/admissions/sessions")
      .set("Host", HOST)
      .set("Cookie", session("institution_admin"))
      .set("X-ERP-Request", "1")
      .send({ ...sessionBody, code: "NOYEAR-1", academic_year_code: "2099-00" });
    expect(res.status).toBe(422);
  });
});

describe("changing an application status", () => {
  it("refuses a status change from a role without the review permission", async () => {
    const res = await request(server())
      .patch(`/v1/admissions/applications/${seeded.applicationId}/status`)
      .set("Host", HOST)
      .set("Cookie", session("staff_viewer"))
      .set("X-ERP-Request", "1")
      .send({ status: "WITHDRAWN" });
    expect(res.status).toBe(403);
  });

  it("lets a registrar move a draft to withdrawn and records who did it and why", async () => {
    const res = await request(server())
      .patch(`/v1/admissions/applications/${seeded.applicationId}/status`)
      .set("Host", HOST)
      .set("Cookie", session("registrar"))
      .set("X-ERP-Request", "1")
      .send({ status: "WITHDRAWN", reason: "applicant asked to withdraw" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: seeded.applicationId, status: "WITHDRAWN" });

    const history = await withTenantTransaction(appPool, tenant, (tx) =>
      tx.query<{ from_status: string; to_status: string; actor_user_id: string; reason: string }>(
        `SELECT from_status, to_status, actor_user_id, reason FROM admission_status_history
          WHERE application_id = $1 ORDER BY occurred_at DESC LIMIT 1`,
        [seeded.applicationId],
      ),
    );
    expect(history.rows[0]).toEqual({
      from_status: "DRAFT",
      to_status: "WITHDRAWN",
      actor_user_id: userIds.registrar,
      reason: "applicant asked to withdraw",
    });
  });

  it("refuses a move the database does not allow", async () => {
    const res = await request(server())
      .patch(`/v1/admissions/applications/${seeded.applicationId}/status`)
      .set("Host", HOST)
      .set("Cookie", session("registrar"))
      .set("X-ERP-Request", "1")
      .send({ status: "DRAFT" });
    expect(res.status).toBe(422);
    expect((res.body as { message: string }).message).toMatch(/not allowed/i);
  });

  it("refuses a status code that does not exist", async () => {
    const res = await request(server())
      .patch(`/v1/admissions/applications/${otherSeeded.applicationId}/status`)
      .set("Host", OTHER_HOST)
      .set("Cookie", session("otherAdmin"))
      .set("X-ERP-Request", "1")
      .send({ status: "NO_SUCH_STATUS" });
    expect(res.status).toBe(422);
  });

  it("cannot change an application that belongs to another institution", async () => {
    const res = await request(server())
      .patch(`/v1/admissions/applications/${otherSeeded.applicationId}/status`)
      .set("Host", HOST)
      .set("Cookie", session("institution_admin"))
      .set("X-ERP-Request", "1")
      .send({ status: "WITHDRAWN" });
    expect(res.status).toBe(404);
  });

  it("rejects a malformed application id", async () => {
    const res = await request(server())
      .patch("/v1/admissions/applications/not-a-uuid/status")
      .set("Host", HOST)
      .set("Cookie", session("registrar"))
      .set("X-ERP-Request", "1")
      .send({ status: "WITHDRAWN" });
    expect(res.status).toBe(400);
  });
});
