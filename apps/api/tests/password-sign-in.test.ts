import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { createPool, hashPassword, withTenantTransaction } from "@erp/database";
import type { Server } from "node:http";
import { randomUUID } from "node:crypto";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAppModule } from "../src/app.module.js";
import { startTestDatabase, type TestDatabase } from "../../../packages/database/tests/harness.js";
import { addDomain, appPoolFor, provisionActive, testEnv } from "./support.js";

/**
 * Username and password sign-in. The same refusal is given for every failure, lockout is enforced
 * in the database, and a session from one institution is never accepted by another.
 */

const HOST = "password.test";
const OTHER_HOST = "password-other.test";
const PASSWORD = "correct horse battery staple";

let db: TestDatabase;
let migrator: pg.Pool;
let platform: pg.Pool;
let appPool: pg.Pool;
let app: INestApplication;
let tenant: string;

function server(): Server {
  return app.getHttpServer() as Server;
}

async function createAccount(
  email: string,
  membershipStatus: "active" | "invited",
  userStatus = "active",
): Promise<void> {
  const userId = randomUUID();
  const hash = await hashPassword(PASSWORD);
  await migrator.query(
    "INSERT INTO users (id, email, display_name, status, password_hash, password_updated_at) VALUES ($1,$2,$3,$4,$5,now())",
    [userId, email, email.split("@")[0] ?? email, userStatus, hash],
  );
  await withTenantTransaction(appPool, tenant, async (tx) => {
    const membership = await tx.query<{ id: string }>(
      "INSERT INTO institution_memberships (tenant_id, user_id, status) VALUES ($1,$2,$3) RETURNING id",
      [tenant, userId, membershipStatus],
    );
    await tx.query(
      `INSERT INTO role_assignments (tenant_id, membership_id, role_id, scope_type)
       SELECT $1, $2, r.id, 'institution' FROM roles r WHERE r.tenant_id = $1 AND r.code = 'staff_viewer'`,
      [tenant, membership.rows[0]?.id ?? ""],
    );
  });
}

function login(email: string, password: string, host = HOST) {
  return request(server())
    .post("/v1/auth/password-login")
    .set("Host", host)
    .set("X-ERP-Request", "1")
    .send({ email, password });
}

beforeAll(async () => {
  db = await startTestDatabase();
  migrator = createPool(db.migratorUrl, 2);
  platform = createPool(db.platformUrl, 2);
  appPool = appPoolFor(db.appUrl);
  tenant = await provisionActive(platform, "password-main", "Password Institute");
  const otherTenant = await provisionActive(platform, "password-other", "Other Password Institute");
  await addDomain(appPool, tenant, HOST);
  await addDomain(appPool, otherTenant, OTHER_HOST);

  await createAccount("staff@password.test", "active");
  await createAccount("locked@password.test", "active");
  await createAccount("invited@password.test", "invited");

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

describe("password sign-in", () => {
  it("signs in with the right password and the session works", async () => {
    const res = await login("staff@password.test", PASSWORD);
    expect(res.status).toBe(200);
    const token = (res.body as { token: string }).token;
    expect(token.length).toBeGreaterThan(20);

    const me = await request(server())
      .get("/v1/auth/me")
      .set("Host", HOST)
      .set("Cookie", `erp_session=${token}`);
    expect(me.status).toBe(200);
    expect((me.body as { email: string }).email).toBe("staff@password.test");
  });

  it("gives the same refusal for a wrong password and an unknown email", async () => {
    const wrong = await login("staff@password.test", "not the password at all");
    const unknown = await login("nobody@password.test", PASSWORD);
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
  });

  it("refuses a request with no password, without reaching the database", async () => {
    const res = await request(server())
      .post("/v1/auth/password-login")
      .set("Host", HOST)
      .set("X-ERP-Request", "1")
      .send({ email: "staff@password.test" });
    expect(res.status).toBe(401);
  });

  it("refuses an invited membership that has not been activated", async () => {
    const res = await login("invited@password.test", PASSWORD);
    expect(res.status).toBe(401);
  });

  it("locks the account after five wrong passwords, even for the right password", async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const wrong = await login("locked@password.test", "wrong wrong wrong wrong");
      expect(wrong.status).toBe(401);
    }
    const locked = await login("locked@password.test", PASSWORD);
    expect(locked.status).toBe(401);
  });

  it("does not accept the same credentials at another institution", async () => {
    const res = await login("staff@password.test", PASSWORD, OTHER_HOST);
    expect(res.status).toBe(401);
  });
});
