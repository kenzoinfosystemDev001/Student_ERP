import type { INestApplication } from "@nestjs/common";
import type { Server } from "node:http";
import { Test } from "@nestjs/testing";
import { createPool, withTenantTransaction } from "@erp/database";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAppModule } from "../src/app.module.js";
import { DATABASE_POOL } from "../src/database.js";
import { startTestDatabase, type TestDatabase } from "../../../packages/database/tests/harness.js";

/**
 * API-level tenant isolation (docs/engineering/04 ISO-01 and the request-boundary rules).
 * The tenant is chosen only by the Host header; real PostgreSQL; RLS enforced by erp_app.
 */

const OPERATOR = "api-test";
const CORRELATION = "api-tests";

let db: TestDatabase;
let app: INestApplication;
let platform: pg.Pool;
let appPool: pg.Pool;
let alphaId: string;

function campusCodes(res: { body: unknown }): string[] {
  return (res.body as { campuses: { code: string }[] }).campuses.map((c) => c.code);
}

function server(): Server {
  return app.getHttpServer() as Server;
}
let betaId: string;

async function provisionActive(slug: string, legalName: string): Promise<string> {
  const created = await platform.query<{ id: string }>(
    "SELECT provision_tenant($1,$2,$3,$4,$5,$6,$7,$8) AS id",
    [slug, legalName, "Asia/Kolkata", "en-IN", "INR", OPERATOR, "api test", CORRELATION],
  );
  const id = created.rows[0]?.id;
  if (id === undefined) throw new Error("provision_tenant returned no id");
  await platform.query("SELECT set_tenant_status($1,'active',$2,$3,$4)", [
    id,
    OPERATOR,
    "api test",
    CORRELATION,
  ]);
  return id;
}

beforeAll(async () => {
  db = await startTestDatabase();
  platform = createPool(db.platformUrl, 1);
  appPool = createPool(db.appUrl, 4);

  alphaId = await provisionActive("api-alpha", "Alpha Institute");
  betaId = await provisionActive("api-beta", "Beta Institute");

  await withTenantTransaction(appPool, alphaId, async (tx) => {
    await tx.query(
      "INSERT INTO tenant_domains (tenant_id, hostname, verification_status) VALUES ($1,'alpha.erp.test','verified')",
      [alphaId],
    );
    await tx.query(
      "INSERT INTO tenant_domains (tenant_id, hostname, verification_status) VALUES ($1,'pending.erp.test','pending')",
      [alphaId],
    );
    await tx.query(
      "INSERT INTO campuses (tenant_id, code, name) VALUES ($1,'ALPHA-MAIN','Alpha main')",
      [alphaId],
    );
  });
  await withTenantTransaction(appPool, betaId, async (tx) => {
    await tx.query(
      "INSERT INTO tenant_domains (tenant_id, hostname, verification_status) VALUES ($1,'beta.erp.test','verified')",
      [betaId],
    );
    await tx.query(
      "INSERT INTO campuses (tenant_id, code, name) VALUES ($1,'BETA-MAIN','Beta main')",
      [betaId],
    );
    await tx.query(
      "INSERT INTO campuses (tenant_id, code, name) VALUES ($1,'BETA-CITY','Beta city')",
      [betaId],
    );
  });

  const AppModule = createAppModule({
    NODE_ENV: "test",
    LOG_LEVEL: "error",
    DATABASE_URL: db.appUrl,
    DATABASE_POOL_MAX: 4,
    API_PORT: 0,
    WEB_URL: "http://localhost:3000",
    CORS_ALLOWED_ORIGINS: ["http://localhost:3000"],
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- Nest option bag, documented form
  app = moduleRef.createNestApplication({ logger: false });
  await app.init();
  expect(app.get(DATABASE_POOL)).toBeDefined();
}, 180_000);

afterAll(async () => {
  await app?.close();
  await appPool?.end();
  await platform?.end();
  await db?.stop();
});

describe("liveness and readiness", () => {
  it("health responds without touching the database", async () => {
    const res = await request(server()).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });

  it("ready responds when the database answers", async () => {
    const res = await request(server()).get("/ready");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ready", database: "up" });
  });
});

describe("tenant resolved from the Host header", () => {
  it("returns the public profile of the tenant that owns the host", async () => {
    const res = await request(server()).get("/v1/tenant").set("Host", "alpha.erp.test");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ slug: "api-alpha", legalName: "Alpha Institute", status: "active" });
  });

  it("matches the host case-insensitively and ignores the port", async () => {
    const res = await request(server()).get("/v1/tenant").set("Host", "ALPHA.erp.test:8080");
    expect(res.status).toBe(200);
    expect((res.body as { slug: string }).slug).toBe("api-alpha");
  });

  it("tenant A's host returns only tenant A's campuses", async () => {
    const res = await request(server()).get("/v1/campuses").set("Host", "alpha.erp.test");
    expect(res.status).toBe(200);
    expect(campusCodes(res)).toEqual(["ALPHA-MAIN"]);
  });

  it("tenant B's host returns only tenant B's campuses", async () => {
    const res = await request(server()).get("/v1/campuses").set("Host", "beta.erp.test");
    expect(res.status).toBe(200);
    expect(campusCodes(res)).toEqual(["BETA-CITY", "BETA-MAIN"]);
  });

  it("a tenant id sent in a header is ignored: A's host still returns A's data", async () => {
    const res = await request(server())
      .get("/v1/campuses")
      .set("Host", "alpha.erp.test")
      .set("X-Tenant-Id", betaId)
      .set("X-Forwarded-Host", "beta.erp.test");
    expect(res.status).toBe(200);
    expect(campusCodes(res)).toEqual(["ALPHA-MAIN"]);
  });

  it("an unknown host gets a plain 404 that reveals nothing about tenants", async () => {
    const res = await request(server()).get("/v1/campuses").set("Host", "nobody.erp.test");
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toMatch(/alpha|beta|tenant/i);
  });

  it("a host whose domain is not verified does not resolve", async () => {
    const res = await request(server()).get("/v1/tenant").set("Host", "pending.erp.test");
    expect(res.status).toBe(404);
  });

  it("a malformed host is refused without reaching the database", async () => {
    const res = await request(server()).get("/v1/tenant").set("Host", "x' OR '1'='1");
    expect(res.status).toBe(404);
  });

  it("a request with no tenant-scoped data cannot read another tenant's campus codes directly", async () => {
    const direct = await appPool.query("SELECT code FROM campuses");
    expect(direct.rowCount).toBe(0);
  });
});
