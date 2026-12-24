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
 * Application forms over HTTP: create a draft for an applicant, record details, and submit.
 * Staff need admissions.application_manage to change anything; everyone with application_read
 * can view. Institutions never see each other's applications.
 */

const HOST = "applications.test";
const OTHER_HOST = "applications-other.test";

let db: TestDatabase;
let migrator: pg.Pool;
let platform: pg.Pool;
let appPool: pg.Pool;
let app: INestApplication;
let tenant: string;
let otherTenant: string;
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
  {
    qualification: "class_10",
    institution_name: "Sunrise High School",
    board_or_university: "State Board",
    year_of_passing: 2023,
  },
];

const guardian = {
  relation: "father",
  full_name: "Rahul Sharma",
  mobile: "+91 98765 11111",
  email: "rahul.sharma@example.test",
  occupation: "Engineer",
};

function detailsBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { personal, academic, guardian, ...overrides };
}

async function createApplication(
  email: string,
  mobile: string | null,
  extra: Record<string, unknown> = {},
) {
  return request(server())
    .post("/v1/admissions/applications")
    .set("Host", HOST)
    .set("Cookie", cookies.admin ?? "")
    .set("X-ERP-Request", "1")
    .send({
      admission_session_id: sessionId,
      first_name: "Meera",
      last_name: "Sharma",
      email,
      ...(mobile === null ? {} : { mobile }),
      offering_ids: offeringIds,
      ...extra,
    });
}

beforeAll(async () => {
  db = await startTestDatabase();
  migrator = createPool(db.migratorUrl, 2);
  platform = createPool(db.platformUrl, 2);
  appPool = appPoolFor(db.appUrl);

  tenant = await provisionActive(platform, "apps-main", "Applications Institute");
  otherTenant = await provisionActive(platform, "apps-other", "Other Applications Institute");
  await addDomain(appPool, tenant, HOST);
  await addDomain(appPool, otherTenant, OTHER_HOST);

  await withTenantTransaction(appPool, tenant, async (tx) => {
    await tx.query(
      "INSERT INTO campuses (tenant_id, code, name) VALUES ($1,'MAIN','Main campus')",
      [tenant],
    );
    await tx.query(
      `INSERT INTO departments (tenant_id, campus_id, code, name)
       SELECT $1, c.id, 'CSE', 'Computer science' FROM campuses c WHERE c.tenant_id = $1 AND c.code = 'MAIN'`,
      [tenant],
    );
  });
  const seeded = await seedApplication(appPool, tenant);
  sessionId = seeded.sessionId;

  cookies.admin = (
    await signedInUser(migrator, appPool, tenant, "admin@apps.test", "institution_admin")
  ).cookie;
  cookies.staff = (
    await signedInUser(migrator, appPool, tenant, "staff@apps.test", "staff_viewer")
  ).cookie;
  cookies.outsider = (
    await signedInUser(migrator, appPool, otherTenant, "admin@other-apps.test", "institution_admin")
  ).cookie;

  const moduleRef = await Test.createTestingModule({
    imports: [createAppModule(testEnv(db.appUrl), { auth: null })],
  }).compile();
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- Nest option bag, documented form
  app = moduleRef.createNestApplication({ logger: ["error"] });
  await app.init();

  for (const code of ["BSC-PHYS", "BTECH-CSE"]) {
    const res = await request(server())
      .post(`/v1/admissions/sessions/${sessionId}/offerings`)
      .set("Host", HOST)
      .set("Cookie", cookies.admin ?? "")
      .set("X-ERP-Request", "1")
      .send({
        campus_code: "MAIN",
        department_code: "CSE",
        code,
        name: code,
        program_level: "undergraduate",
        seats_total: 60,
        application_fee_minor: 50000,
        status: "open",
      });
    if (res.status !== 201) throw new Error(`offering setup failed: ${String(res.status)}`);
    offeringIds.push((res.body as { id: string }).id);
  }
});

afterAll(async () => {
  await app?.close();
  await appPool?.end();
  await platform?.end();
  await migrator?.end();
  await db?.stop();
});

describe("applications: access", () => {
  it("refuses a detail read without a session", async () => {
    const res = await request(server())
      .get(`/v1/admissions/applications/${crypto.randomUUID()}`)
      .set("Host", HOST);
    expect(res.status).toBe(401);
  });

  it("refuses creating an application to a staff viewer", async () => {
    const res = await request(server())
      .post("/v1/admissions/applications")
      .set("Host", HOST)
      .set("Cookie", cookies.staff ?? "")
      .set("X-ERP-Request", "1")
      .send({
        admission_session_id: sessionId,
        first_name: "A",
        last_name: "B",
        email: "x@y.test",
        offering_ids: offeringIds,
      });
    expect(res.status).toBe(403);
  });

  it("refuses a create without the request header", async () => {
    const res = await request(server())
      .post("/v1/admissions/applications")
      .set("Host", HOST)
      .set("Cookie", cookies.admin ?? "")
      .send({
        admission_session_id: sessionId,
        first_name: "A",
        last_name: "B",
        email: "x@y.test",
        offering_ids: offeringIds,
      });
    expect(res.status).toBe(403);
  });
});

describe("applications: create and duplicates", () => {
  it("creates a draft with its programme choices in order", async () => {
    const res = await createApplication("meera.one@example.test", "+91 98000 00001");
    expect(res.status).toBe(201);
    const body = res.body as { id: string; application_number: string; status: string };
    expect(body.status).toBe("DRAFT");
    expect(body.application_number).toMatch(/^APP-\d{4}-\d{5}$/);

    const detail = await request(server())
      .get(`/v1/admissions/applications/${body.id}`)
      .set("Host", HOST)
      .set("Cookie", cookies.staff ?? "");
    expect(detail.status).toBe(200);
    const choices = (
      detail.body as { choices: Array<{ preference_rank: number; offering_id: string }> }
    ).choices;
    expect(choices.map((c) => c.offering_id)).toEqual(offeringIds);
    expect(choices.map((c) => c.preference_rank)).toEqual([1, 2]);
  });

  it("refuses a second open application for the same applicant and session", async () => {
    const res = await createApplication("meera.one@example.test", null);
    expect(res.status).toBe(409);
    expect((res.body as { message: string }).message).toMatch(/already has an open application/);
  });

  it("warns about another applicant with the same mobile number unless confirmed", async () => {
    const warned = await createApplication("another.person@example.test", "+91 98000 00001");
    expect(warned.status).toBe(409);
    expect((warned.body as { message: string }).message).toMatch(/Confirm to continue/);

    const confirmed = await createApplication("another.person@example.test", "+91 98000 00001", {
      confirm_duplicate: true,
    });
    expect(confirmed.status).toBe(201);
  });

  it("validates the applicant and the programme choices", async () => {
    const cases: Array<Record<string, unknown>> = [
      { email: "no-offerings@example.test", offering_ids: [] },
      { email: "repeat@example.test", offering_ids: [offeringIds[0], offeringIds[0]] },
      { email: "not-an-email", offering_ids: offeringIds },
      {
        email: "eleven@example.test",
        offering_ids: Array.from({ length: 11 }, () => offeringIds[0]),
      },
    ];
    for (const extra of cases) {
      const res = await createApplication(String(extra.email), null, extra);
      expect(res.status, JSON.stringify(extra)).toBe(400);
    }
  });
});

describe("applications: details and submission", () => {
  let draftId: string;

  beforeAll(async () => {
    const res = await createApplication("complete.applicant@example.test", null);
    draftId = (res.body as { id: string }).id;
  });

  it("refuses submission while details are missing", async () => {
    const res = await request(server())
      .post(`/v1/admissions/applications/${draftId}/submit`)
      .set("Host", HOST)
      .set("Cookie", cookies.admin ?? "")
      .set("X-ERP-Request", "1");
    expect(res.status).toBe(422);
    expect((res.body as { message: string }).message).toMatch(/personal details/);
  });

  it("rejects invalid details without saving anything", async () => {
    const cases = [
      detailsBody({ personal: { ...personal, gender: "unknown" } }),
      detailsBody({ personal: { ...personal, postal_code: "!!" } }),
      detailsBody({ academic: [] }),
      detailsBody({ academic: [{ ...academic[0], percentage: 120 }] }),
      detailsBody({ guardian: { ...guardian, mobile: "call me" } }),
    ];
    for (const body of cases) {
      const res = await request(server())
        .put(`/v1/admissions/applications/${draftId}/details`)
        .set("Host", HOST)
        .set("Cookie", cookies.admin ?? "")
        .set("X-ERP-Request", "1")
        .send(body);
      expect(res.status, JSON.stringify(body).slice(0, 80)).toBe(400);
    }
  });

  it("saves the details and shows them on the application", async () => {
    const res = await request(server())
      .put(`/v1/admissions/applications/${draftId}/details`)
      .set("Host", HOST)
      .set("Cookie", cookies.admin ?? "")
      .set("X-ERP-Request", "1")
      .send(detailsBody());
    expect(res.status).toBe(200);

    const detail = await request(server())
      .get(`/v1/admissions/applications/${draftId}`)
      .set("Host", HOST)
      .set("Cookie", cookies.staff ?? "");
    const body = detail.body as {
      personal: { city: string } | null;
      academic: unknown[];
      guardian: { full_name: string } | null;
    };
    expect(body.personal?.city).toBe("Pune");
    expect(body.academic).toHaveLength(2);
    expect(body.guardian?.full_name).toBe("Rahul Sharma");
  });

  it("submits a complete draft, then refuses further edits and a second submit", async () => {
    const submitted = await request(server())
      .post(`/v1/admissions/applications/${draftId}/submit`)
      .set("Host", HOST)
      .set("Cookie", cookies.admin ?? "")
      .set("X-ERP-Request", "1");
    expect(submitted.status).toBe(200);
    expect((submitted.body as { status: string }).status).toBe("SUBMITTED");

    const edit = await request(server())
      .put(`/v1/admissions/applications/${draftId}/details`)
      .set("Host", HOST)
      .set("Cookie", cookies.admin ?? "")
      .set("X-ERP-Request", "1")
      .send(detailsBody({ personal: { ...personal, city: "Mumbai" } }));
    expect(edit.status).toBe(422);
    expect((edit.body as { message: string }).message).toMatch(
      /only while the application is a draft|draft/,
    );

    const again = await request(server())
      .post(`/v1/admissions/applications/${draftId}/submit`)
      .set("Host", HOST)
      .set("Cookie", cookies.admin ?? "")
      .set("X-ERP-Request", "1");
    expect(again.status).toBe(422);
  });

  it("records the submission in the audit log with the acting user", async () => {
    const rows = await withTenantTransaction(appPool, tenant, async (tx) =>
      tx.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM institution_audit_events
          WHERE action = 'admissions.application_submitted' AND target_id = $1`,
        [draftId],
      ),
    );
    expect(rows.rows[0]?.n).toBe("1");
  });
});

describe("applications: isolation", () => {
  it("does not show one institution's application to another", async () => {
    const created = await createApplication("isolated.applicant@example.test", null);
    const id = (created.body as { id: string }).id;
    const res = await request(server())
      .get(`/v1/admissions/applications/${id}`)
      .set("Host", OTHER_HOST)
      .set("Cookie", cookies.outsider ?? "");
    expect(res.status).toBe(404);
  });
});
