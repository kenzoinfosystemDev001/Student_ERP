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
 * Programme set-up over HTTP. Creating a programme needs admissions.session_manage, and it must
 * name an existing campus and department of the same institution.
 */

const HOST = "offerings.test";

let db: TestDatabase;
let migrator: pg.Pool;
let platform: pg.Pool;
let appPool: pg.Pool;
let app: INestApplication;
let sessionId: string;
const cookies: Record<string, string> = {};

function server(): Server {
  return app.getHttpServer() as Server;
}

const valid = {
  campus_code: "MAIN",
  department_code: "CSE",
  code: "BTECH-CSE",
  name: "B.Tech Computer Science",
  program_level: "undergraduate",
  selection_method: "merit",
  seats_total: 60,
  application_fee_minor: 50000,
  status: "open",
};

beforeAll(async () => {
  db = await startTestDatabase();
  migrator = createPool(db.migratorUrl, 2);
  platform = createPool(db.platformUrl, 2);
  appPool = appPoolFor(db.appUrl);

  const tenant = await provisionActive(platform, "offer-main", "Offering Institute");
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

  cookies.admin = (
    await signedInUser(migrator, appPool, tenant, "admin@offer.test", "institution_admin")
  ).cookie;
  cookies.officer = (
    await signedInUser(migrator, appPool, tenant, "officer@offer.test", "admission_officer")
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

function create(cookie: string, body: Record<string, unknown>) {
  return request(server())
    .post(`/v1/admissions/sessions/${sessionId}/offerings`)
    .set("Host", HOST)
    .set("Cookie", cookie)
    .set("X-ERP-Request", "1")
    .send(body);
}

describe("programmes", () => {
  it("refuses a create for an officer who cannot manage sessions", async () => {
    const res = await create(cookies.officer ?? "", valid);
    expect(res.status).toBe(403);
  });

  it("creates an open programme and lists it for the session", async () => {
    const res = await create(cookies.admin ?? "", valid);
    expect(res.status).toBe(201);
    expect((res.body as { status: string }).status).toBe("open");

    const list = await request(server())
      .get(`/v1/admissions/offerings?session_id=${sessionId}`)
      .set("Host", HOST)
      .set("Cookie", cookies.officer ?? "");
    expect(list.status).toBe(200);
    const items = (list.body as { items: Array<{ code: string; campus_code: string }> }).items;
    expect(items.some((item) => item.code === "BTECH-CSE" && item.campus_code === "MAIN")).toBe(
      true,
    );
  });

  it("refuses a second programme with the same code in the session", async () => {
    const res = await create(cookies.admin ?? "", valid);
    expect(res.status).toBe(422);
    expect((res.body as { message: string }).message).toMatch(/already exists/);
  });

  it("refuses an unknown campus or department", async () => {
    const res = await create(cookies.admin ?? "", {
      ...valid,
      code: "NEW-ONE",
      campus_code: "NOWHERE",
    });
    expect(res.status).toBe(422);
  });

  it("validates the programme fields", async () => {
    const cases = [
      { ...valid, code: "bad code!" },
      { ...valid, program_level: "kindergarten" },
      { ...valid, seats_total: -1 },
      { ...valid, application_fee_minor: 1.5 },
      { ...valid, name: "" },
    ];
    for (const body of cases) {
      const res = await create(cookies.admin ?? "", body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });
});
