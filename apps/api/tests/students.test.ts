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
 * Student records over HTTP. A confirmed admission is enrolled into a student record; the profile
 * and lifecycle change with history; each role gets only what its permissions allow.
 */

const HOST = "students.test";
const OTHER_HOST = "students-other.test";

let db: TestDatabase;
let migrator: pg.Pool;
let platform: pg.Pool;
let appPool: pg.Pool;
let app: INestApplication;
let tenant: string;
let sessionId: string;
const offeringIds: string[] = [];
const cookies: Record<string, string> = {};

function server(): Server {
  return app.getHttpServer() as Server;
}

const personal = {
  date_of_birth: "2007-04-12",
  gender: "female",
  nationality: "Indian",
  address_line: "14 Lake View Road",
  city: "Pune",
  state: "Maharashtra",
  postal_code: "411001",
};
const academic = [
  {
    qualification: "class_12",
    institution_name: "Sunrise Junior College",
    board_or_university: "State Board",
    year_of_passing: 2025,
    percentage: 88.5,
  },
];
const guardian = {
  relation: "father",
  full_name: "Rahul Sharma",
  mobile: "+91 98765 11111",
  occupation: "Engineer",
};

const CONFIRM_PATH = [
  "DOCUMENTS_PENDING",
  "UNDER_VERIFICATION",
  "ELIGIBILITY_PENDING",
  "ELIGIBLE",
  "UNDER_REVIEW",
  "SELECTED",
  "OFFER_ISSUED",
  "OFFER_ACCEPTED",
  "ADMISSION_CONFIRMED",
];

/** Creates a submitted application and walks it through the statuses to a confirmed admission. */
async function confirmedApplication(email: string): Promise<string> {
  const created = await request(server())
    .post("/v1/admissions/applications")
    .set("Host", HOST)
    .set("Cookie", cookies.admin ?? "")
    .set("X-ERP-Request", "1")
    .send({
      admission_session_id: sessionId,
      first_name: "Meera",
      last_name: "Sharma",
      email,
      offering_ids: offeringIds,
    });
  const id = (created.body as { id: string }).id;
  await request(server())
    .put(`/v1/admissions/applications/${id}/details`)
    .set("Host", HOST)
    .set("Cookie", cookies.admin ?? "")
    .set("X-ERP-Request", "1")
    .send({ personal, academic, guardian });
  await request(server())
    .post(`/v1/admissions/applications/${id}/submit`)
    .set("Host", HOST)
    .set("Cookie", cookies.admin ?? "")
    .set("X-ERP-Request", "1");
  for (const status of CONFIRM_PATH) {
    const res = await request(server())
      .patch(`/v1/admissions/applications/${id}/status`)
      .set("Host", HOST)
      .set("Cookie", cookies.admin ?? "")
      .set("X-ERP-Request", "1")
      .send({ status, reason: "test progression" });
    if (res.status !== 200) throw new Error(`could not reach ${status}: ${String(res.status)}`);
  }
  return id;
}

beforeAll(async () => {
  db = await startTestDatabase();
  migrator = createPool(db.migratorUrl, 2);
  platform = createPool(db.platformUrl, 2);
  appPool = appPoolFor(db.appUrl);

  tenant = await provisionActive(platform, "students-main", "Students Institute");
  const otherTenant = await provisionActive(platform, "students-other", "Other Students Institute");
  await addDomain(appPool, tenant, HOST);
  await addDomain(appPool, otherTenant, OTHER_HOST);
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

  cookies.admin = (
    await signedInUser(migrator, appPool, tenant, "admin@students.test", "institution_admin")
  ).cookie;
  cookies.registrar = (
    await signedInUser(migrator, appPool, tenant, "registrar@students.test", "registrar")
  ).cookie;
  cookies.officer = (
    await signedInUser(migrator, appPool, tenant, "officer@students.test", "admission_officer")
  ).cookie;
  cookies.outsider = (
    await signedInUser(
      migrator,
      appPool,
      otherTenant,
      "admin@other-students.test",
      "institution_admin",
    )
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
  offeringIds.push((offering.body as { id: string }).id);
});

afterAll(async () => {
  await app?.close();
  await appPool?.end();
  await platform?.end();
  await migrator?.end();
  await db?.stop();
});

describe("enrollment", () => {
  it("refuses an enrollment for a role without enrollment permission", async () => {
    const applicationId = await confirmedApplication("officer.try@example.test");
    const res = await request(server())
      .post(`/v1/admissions/applications/${applicationId}/enroll`)
      .set("Host", HOST)
      .set("Cookie", cookies.officer ?? "")
      .set("X-ERP-Request", "1");
    expect(res.status).toBe(403);
  });

  it("refuses an enrollment before the admission is confirmed", async () => {
    const created = await request(server())
      .post("/v1/admissions/applications")
      .set("Host", HOST)
      .set("Cookie", cookies.admin ?? "")
      .set("X-ERP-Request", "1")
      .send({
        admission_session_id: sessionId,
        first_name: "Early",
        last_name: "Draft",
        email: "early.draft@example.test",
        offering_ids: offeringIds,
      });
    const res = await request(server())
      .post(`/v1/admissions/applications/${(created.body as { id: string }).id}/enroll`)
      .set("Host", HOST)
      .set("Cookie", cookies.registrar ?? "")
      .set("X-ERP-Request", "1");
    expect(res.status).toBe(422);
  });

  it("enrolls a confirmed admission into a student record", async () => {
    const applicationId = await confirmedApplication("enrolled.student@example.test");
    const res = await request(server())
      .post(`/v1/admissions/applications/${applicationId}/enroll`)
      .set("Host", HOST)
      .set("Cookie", cookies.registrar ?? "")
      .set("X-ERP-Request", "1");
    expect(res.status).toBe(201);
    expect((res.body as { student_number: string }).student_number).toMatch(/^STU-\d{4}-\d{5}$/);
    expect((res.body as { application_status: string }).application_status).toBe("ENROLLED");

    const again = await request(server())
      .post(`/v1/admissions/applications/${applicationId}/enroll`)
      .set("Host", HOST)
      .set("Cookie", cookies.registrar ?? "")
      .set("X-ERP-Request", "1");
    expect(again.status).toBe(422);
  });
});

describe("student record", () => {
  let studentId: string;

  beforeAll(async () => {
    const applicationId = await confirmedApplication("record.student@example.test");
    const res = await request(server())
      .post(`/v1/admissions/applications/${applicationId}/enroll`)
      .set("Host", HOST)
      .set("Cookie", cookies.registrar ?? "")
      .set("X-ERP-Request", "1");
    studentId = (res.body as { student_id: string }).student_id;
  });

  it("shows the profile, enrollment, next statuses and history", async () => {
    const res = await request(server())
      .get(`/v1/students/${studentId}`)
      .set("Host", HOST)
      .set("Cookie", cookies.registrar ?? "");
    expect(res.status).toBe(200);
    const body = res.body as {
      status: string;
      first_name: string;
      enrollment: { programme_code: string } | null;
      next_statuses: string[];
      status_history: Array<{ to_status: string }>;
    };
    expect(body.status).toBe("ADMITTED");
    expect(body.first_name).toBe("Meera");
    expect(body.enrollment?.programme_code).toBe("BSC-CS");
    expect(body.next_statuses).toContain("ACTIVE");
    expect(body.status_history.map((row) => row.to_status)).toContain("ADMITTED");
  });

  it("changes the profile with history, and refuses a role without management permission", async () => {
    const denied = await request(server())
      .patch(`/v1/students/${studentId}`)
      .set("Host", HOST)
      .set("Cookie", cookies.officer ?? "")
      .set("X-ERP-Request", "1")
      .send({ first_name: "Mira", reason: "name spelling" });
    expect(denied.status).toBe(403);

    const res = await request(server())
      .patch(`/v1/students/${studentId}`)
      .set("Host", HOST)
      .set("Cookie", cookies.registrar ?? "")
      .set("X-ERP-Request", "1")
      .send({ first_name: "Mira", email: "Mira.Sharma@Example.test", reason: "name spelling" });
    expect(res.status).toBe(200);
    expect((res.body as { changed: string[] }).changed.sort()).toEqual(["email", "first_name"]);

    const detail = await request(server())
      .get(`/v1/students/${studentId}`)
      .set("Host", HOST)
      .set("Cookie", cookies.registrar ?? "");
    const history = (
      detail.body as {
        profile_history: Array<{
          field_name: string;
          old_value: string;
          new_value: string;
          reason: string;
        }>;
      }
    ).profile_history;
    const firstName = history.find((row) => row.field_name === "first_name");
    expect(firstName?.old_value).toBe("Meera");
    expect(firstName?.new_value).toBe("Mira");
    expect(firstName?.reason).toBe("name spelling");
    expect((detail.body as { email: string }).email).toBe("mira.sharma@example.test");
  });

  it("refuses a profile change with no reason or nothing to change", async () => {
    const noReason = await request(server())
      .patch(`/v1/students/${studentId}`)
      .set("Host", HOST)
      .set("Cookie", cookies.registrar ?? "")
      .set("X-ERP-Request", "1")
      .send({ first_name: "Other" });
    expect(noReason.status).toBe(400);

    const nothing = await request(server())
      .patch(`/v1/students/${studentId}`)
      .set("Host", HOST)
      .set("Cookie", cookies.registrar ?? "")
      .set("X-ERP-Request", "1")
      .send({});
    expect(nothing.status).toBe(400);
  });

  it("follows the lifecycle and refuses transitions the rules do not allow", async () => {
    const activate = await request(server())
      .post(`/v1/students/${studentId}/status`)
      .set("Host", HOST)
      .set("Cookie", cookies.registrar ?? "")
      .set("X-ERP-Request", "1")
      .send({ status: "ACTIVE", reason: "first day of classes" });
    expect(activate.status).toBe(200);

    const backwards = await request(server())
      .post(`/v1/students/${studentId}/status`)
      .set("Host", HOST)
      .set("Cookie", cookies.registrar ?? "")
      .set("X-ERP-Request", "1")
      .send({ status: "ADMITTED", reason: "mistake" });
    expect(backwards.status).toBe(422);

    const leave = await request(server())
      .post(`/v1/students/${studentId}/status`)
      .set("Host", HOST)
      .set("Cookie", cookies.registrar ?? "")
      .set("X-ERP-Request", "1")
      .send({ status: "ON_LEAVE", reason: "medical leave approved" });
    expect(leave.status).toBe(200);

    const detail = await request(server())
      .get(`/v1/students/${studentId}`)
      .set("Host", HOST)
      .set("Cookie", cookies.registrar ?? "");
    const body = detail.body as {
      status: string;
      next_statuses: string[];
      status_history: Array<{ to_status: string; reason: string }>;
    };
    expect(body.status).toBe("ON_LEAVE");
    expect(body.next_statuses).toContain("ACTIVE");
    expect(body.status_history[0]?.to_status).toBe("ON_LEAVE");
    expect(body.status_history[0]?.reason).toBe("medical leave approved");
  });

  it("requires a reason and a known status for a lifecycle change", async () => {
    const noReason = await request(server())
      .post(`/v1/students/${studentId}/status`)
      .set("Host", HOST)
      .set("Cookie", cookies.registrar ?? "")
      .set("X-ERP-Request", "1")
      .send({ status: "ACTIVE" });
    expect(noReason.status).toBe(400);

    const unknown = await request(server())
      .post(`/v1/students/${studentId}/status`)
      .set("Host", HOST)
      .set("Cookie", cookies.registrar ?? "")
      .set("X-ERP-Request", "1")
      .send({ status: "NOT_A_STATUS", reason: "x" });
    expect(unknown.status).toBe(422);
  });

  it("does not show a student to another institution", async () => {
    const res = await request(server())
      .get(`/v1/students/${studentId}`)
      .set("Host", OTHER_HOST)
      .set("Cookie", cookies.outsider ?? "");
    expect(res.status).toBe(404);
  });

  it("keeps the enrollment history in the database as well", async () => {
    const rows = await withTenantTransaction(appPool, tenant, async (tx) =>
      tx.query<{ n: string }>(
        "SELECT count(*)::text AS n FROM student_enrollments WHERE student_id = $1",
        [studentId],
      ),
    );
    expect(rows.rows[0]?.n).toBe("1");
  });
});
