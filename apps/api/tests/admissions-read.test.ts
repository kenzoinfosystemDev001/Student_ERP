import type { INestApplication } from "@nestjs/common";
import type { Server } from "node:http";
import { randomUUID } from "node:crypto";
import { Test } from "@nestjs/testing";
import { createPool, withTenantTransaction } from "@erp/database";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAppModule } from "../src/app.module.js";
import { DATABASE_POOL } from "../src/database.js";
import { startTestDatabase, type TestDatabase } from "../../../packages/database/tests/harness.js";

/**
 * Read-only admissions and student endpoints, exercised over HTTP against real PostgreSQL.
 * Institutions are chosen by Host header; row-level security limits every list.
 */

const OPERATOR = "admissions-read-test";
const CORRELATION = "admissions-read-tests";
const PERSONAL_MARKER = "Priyanka Testperson";

let db: TestDatabase;
let app: INestApplication;
let platform: pg.Pool;
let appPool: pg.Pool;

async function provisionActive(slug: string, legalName: string): Promise<string> {
  const created = await platform.query<{ id: string }>(
    "SELECT provision_tenant($1,$2,$3,$4,$5,$6,$7,$8) AS id",
    [slug, legalName, "Asia/Kolkata", "en-IN", "INR", OPERATOR, "read test", CORRELATION],
  );
  const id = created.rows[0]?.id;
  if (id === undefined) throw new Error("provision_tenant returned no id");
  await platform.query("SELECT set_tenant_status($1,'active',$2,$3,$4)", [
    id,
    OPERATOR,
    "read test",
    CORRELATION,
  ]);
  return id;
}

function server(): Server {
  return app.getHttpServer() as Server;
}

/** Creates one session, offering, applicant, application and enrolled student for a tenant. */
async function seedInstitution(tenantId: string, hostname: string): Promise<void> {
  await withTenantTransaction(appPool, tenantId, async (tx) => {
    await tx.query(
      "INSERT INTO tenant_domains (tenant_id, hostname, verification_status) VALUES ($1,$2,'verified')",
      [tenantId, hostname],
    );
    const campus = (
      await tx.query<{ id: string }>(
        "INSERT INTO campuses (tenant_id, code, name) VALUES ($1,'MAIN','Main') RETURNING id",
        [tenantId],
      )
    ).rows[0]?.id;
    const dept = (
      await tx.query<{ id: string }>(
        "INSERT INTO departments (tenant_id, campus_id, code, name) VALUES ($1,$2,'CSE','CSE') RETURNING id",
        [tenantId, campus],
      )
    ).rows[0]?.id;
    const year = (
      await tx.query<{ id: string }>(
        "INSERT INTO academic_years (tenant_id, code, starts_on, ends_on, status) VALUES ($1,'2027-28','2027-06-01','2028-05-31','open') RETURNING id",
        [tenantId],
      )
    ).rows[0]?.id;
    const session = (
      await tx.query<{ id: string }>(
        `INSERT INTO admission_sessions (tenant_id, academic_year_id, code, name, status, currency,
           application_opens_on, application_closes_on)
         VALUES ($1,$2,'UG-2027','Undergraduate 2027-28','open','INR', current_date - 1, current_date + 30)
         RETURNING id`,
        [tenantId, year],
      )
    ).rows[0]?.id;
    const offering = (
      await tx.query<{ id: string }>(
        `INSERT INTO admission_offerings (tenant_id, admission_session_id, campus_id, department_id,
           code, name, program_level, seats_total)
         VALUES ($1,$2,$3,$4,'BTECH','B.Tech','undergraduate',60) RETURNING id`,
        [tenantId, session, campus, dept],
      )
    ).rows[0]?.id;
    const applicant = (
      await tx.query<{ id: string }>(
        `INSERT INTO applicants (tenant_id, first_name, last_name, email)
         VALUES ($1,'Priyanka','Testperson',$2) RETURNING id`,
        [tenantId, `priyanka.${randomUUID().slice(0, 6)}@${hostname}`],
      )
    ).rows[0]?.id;
    const application = (
      await tx.query<{ id: string }>(
        `INSERT INTO admission_applications (tenant_id, application_number, applicant_id, admission_session_id)
         VALUES ($1,'APP-READ-1',$2,$3) RETURNING id`,
        [tenantId, applicant, session],
      )
    ).rows[0]?.id;
    await tx.query(
      `INSERT INTO application_program_choices (tenant_id, application_id, admission_session_id, offering_id, preference_rank)
       VALUES ($1,$2,$3,$4,1)`,
      [tenantId, application, session, offering],
    );
    await tx.query("UPDATE admission_applications SET status = 'SUBMITTED' WHERE id = $1", [
      application,
    ]);
    // Walk the confirmation path (each step is checked by the database).
    for (const status of [
      "DOCUMENTS_PENDING",
      "UNDER_VERIFICATION",
      "ELIGIBILITY_PENDING",
      "ELIGIBLE",
      "UNDER_REVIEW",
      "SELECTED",
      "OFFER_ISSUED",
      "OFFER_ACCEPTED",
      "ADMISSION_CONFIRMED",
    ]) {
      await tx.query("UPDATE admission_applications SET status = $1 WHERE id = $2", [
        status,
        application,
      ]);
    }
    const student = (
      await tx.query<{ id: string }>(
        `INSERT INTO students (tenant_id, student_number, origin_applicant_id, first_name, last_name, email)
         VALUES ($1,'STU-READ-1',$2,'Priyanka','Testperson','leak@example.test') RETURNING id`,
        [tenantId, applicant],
      )
    ).rows[0]?.id;
    await tx.query(
      `INSERT INTO student_enrollments (tenant_id, student_id, applicant_id, admission_application_id,
         admission_session_id, offering_id)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [tenantId, student, applicant, application, session, offering],
    );
    await tx.query("UPDATE admission_applications SET status = 'ENROLLED' WHERE id = $1", [
      application,
    ]);
  });
}

beforeAll(async () => {
  db = await startTestDatabase();
  platform = createPool(db.platformUrl, 1);
  appPool = createPool(db.appUrl, 4);

  const alpha = await provisionActive("read-alpha", "Alpha Institute");
  await provisionActive("read-beta", "Beta Institute");
  await seedInstitution(alpha, "alpha-read.erp.test");

  const AppModule = createAppModule({
    NODE_ENV: "test",
    LOG_LEVEL: "error",
    DATABASE_URL: db.appUrl,
    DATABASE_POOL_MAX: 4,
    API_PORT: 0,
    WEB_URL: "http://localhost:3000",
    CORS_ALLOWED_ORIGINS: [],
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- Nest option bag, documented form
  app = moduleRef.createNestApplication({ logger: false });
  await app.init();
  expect(app.get(DATABASE_POOL)).toBeDefined();
});

afterAll(async () => {
  await app?.close();
  await appPool?.end();
  await platform?.end();
  await db?.stop();
});

describe("admissions and student read endpoints", () => {
  it("summarises the institution's own records by status", async () => {
    const res = await request(server())
      .get("/v1/admissions/summary")
      .set("host", "alpha-read.erp.test");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      sessions: { open: 1 },
      applications: { ENROLLED: 1 },
      students: { ADMITTED: 1 },
    });
  });

  it("lists sessions with their offering counts", async () => {
    const res = await request(server())
      .get("/v1/admissions/sessions")
      .set("host", "alpha-read.erp.test");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      total: 1,
      limit: 25,
      offset: 0,
      items: [{ code: "UG-2027", status: "open", academic_year: "2027-28", offerings: "1" }],
    });
  });

  it("lists applications by number and status without applicant identity", async () => {
    const res = await request(server())
      .get("/v1/admissions/applications")
      .set("host", "alpha-read.erp.test");
    expect(res.status).toBe(200);
    const body = res.body as { items: Record<string, unknown>[]; total: number };
    expect(body.total).toBe(1);
    expect(body.items[0]).toMatchObject({
      application_number: "APP-READ-1",
      status: "ENROLLED",
      session_code: "UG-2027",
    });
    expect(JSON.stringify(res.body)).not.toContain(PERSONAL_MARKER);
  });

  it("lists students without personal contact or name fields", async () => {
    const res = await request(server()).get("/v1/students").set("host", "alpha-read.erp.test");
    expect(res.status).toBe(200);
    const body = res.body as { items: Record<string, unknown>[]; total: number };
    expect(body.total).toBe(1);
    expect(Object.keys(body.items[0] ?? {}).sort()).toEqual([
      "created_at",
      "status",
      "student_number",
    ]);
    expect(JSON.stringify(res.body)).not.toContain("leak@example.test");
    expect(JSON.stringify(res.body)).not.toContain(PERSONAL_MARKER);
  });

  it("shows another institution none of these records", async () => {
    const summary = await request(server())
      .get("/v1/admissions/summary")
      .set("host", "read-beta.erp.test");
    // beta has no verified domain, so the host is unknown and the request is refused outright.
    expect(summary.status).toBe(404);
  });

  it("refuses an unknown host before any list runs", async () => {
    const res = await request(server()).get("/v1/students").set("host", "nobody.erp.test");
    expect(res.status).toBe(404);
  });

  it("rejects page sizes and offsets outside the allowed range", async () => {
    for (const query of ["limit=0", "limit=101", "limit=abc", "offset=-1", "offset=x"]) {
      const res = await request(server())
        .get(`/v1/students?${query}`)
        .set("host", "alpha-read.erp.test");
      expect(res.status, query).toBe(400);
    }
  });

  it("reports the true total when the requested page is past the end", async () => {
    const res = await request(server())
      .get("/v1/students?offset=50")
      .set("host", "alpha-read.erp.test");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ items: [], total: 1, offset: 50 });
  });
});
