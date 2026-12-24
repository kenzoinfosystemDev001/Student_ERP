import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { createPool, withTenantTransaction } from "@erp/database";
import type { Server } from "node:http";
import { randomBytes, createHash, randomUUID } from "node:crypto";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAppModule } from "../src/app.module.js";
import { startTestDatabase, type TestDatabase } from "../../../packages/database/tests/harness.js";
import {
  addDomain,
  appPoolFor,
  provisionActive,
  signedInUser,
  startIdentityProvider,
  testEnv,
  WEB_URL,
  type Identity,
  type IdentityProvider,
} from "./support.js";

/**
 * Sign-in over HTTP against real PostgreSQL and a local OpenID Connect provider. Covers every
 * failure the login must refuse, and the session rules that follow a successful sign-in.
 */

let db: TestDatabase;
let migrator: pg.Pool;
let platform: pg.Pool;
let appPool: pg.Pool;
let idp: IdentityProvider;
let app: INestApplication;
let disabledApp: INestApplication;
let alpha: string;
let beta: string;

const ALPHA_HOST = "alpha.test";
const BETA_HOST = "beta.test";

function server(target: INestApplication): Server {
  return target.getHttpServer() as Server;
}

async function invite(tenantId: string, email: string): Promise<void> {
  await withTenantTransaction(appPool, tenantId, async (tx) => {
    const user = await tx.query<{ id: string }>(
      "SELECT erp_private.find_or_invite_user($1, $2) AS id",
      [email, email.split("@")[0] ?? email],
    );
    const membership = await tx.query<{ id: string }>(
      "INSERT INTO institution_memberships (tenant_id, user_id, status) VALUES ($1,$2,'invited') RETURNING id",
      [tenantId, user.rows[0]?.id],
    );
    await tx.query(
      `INSERT INTO role_assignments (tenant_id, membership_id, role_id, scope_type)
       SELECT $1, $2, r.id, 'institution' FROM roles r WHERE r.tenant_id = $1 AND r.code = 'institution_admin'`,
      [tenantId, membership.rows[0]?.id],
    );
  });
}

interface Attempt {
  status: number;
  location: string | undefined;
  cookie: string | undefined;
  callbackPath: string | undefined;
}

/** Runs the browser part of sign-in: login redirect, provider, then the API callback. */
async function attemptSignIn(host: string, identity: Identity): Promise<Attempt> {
  idp.nextIdentity = identity;
  const start = await request(server(app)).get("/v1/auth/login").set("Host", host);
  if (start.status !== 302 || typeof start.headers.location !== "string") {
    throw new Error(`login did not redirect: ${String(start.status)}`);
  }
  const authorize = await fetch(start.headers.location, { redirect: "manual" });
  const back = authorize.headers.get("location");
  if (back === null) {
    return { status: 0, location: undefined, cookie: undefined, callbackPath: undefined };
  }
  const callback = new URL(back);
  const callbackPath = `${callback.pathname}${callback.search}`;
  const response = await request(server(app)).get(callbackPath).set("Host", host);
  const setCookie = response.headers["set-cookie"] as string[] | string | undefined;
  return {
    status: response.status,
    location: typeof response.headers.location === "string" ? response.headers.location : undefined,
    cookie: Array.isArray(setCookie) ? setCookie[0] : setCookie,
    callbackPath,
  };
}

beforeAll(async () => {
  db = await startTestDatabase();
  migrator = createPool(db.migratorUrl, 2);
  platform = createPool(db.platformUrl, 2);
  appPool = appPoolFor(db.appUrl);
  idp = await startIdentityProvider();

  alpha = await provisionActive(platform, "auth-alpha", "Alpha Institute");
  beta = await provisionActive(platform, "auth-beta", "Beta Institute");
  await addDomain(appPool, alpha, ALPHA_HOST);
  await addDomain(appPool, beta, BETA_HOST);

  const moduleRef = await Test.createTestingModule({
    imports: [createAppModule(testEnv(db.appUrl), { auth: idp.settings })],
  }).compile();
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- Nest option bag, documented form
  app = moduleRef.createNestApplication({ logger: ["error"] });
  await app.init();

  const disabledRef = await Test.createTestingModule({
    imports: [createAppModule(testEnv(db.appUrl), { auth: null })],
  }).compile();
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- Nest option bag, documented form
  disabledApp = disabledRef.createNestApplication({ logger: ["error"] });
  await disabledApp.init();
});

afterAll(async () => {
  await app?.close();
  await disabledApp?.close();
  await idp?.close();
  await appPool?.end();
  await platform?.end();
  await migrator?.end();
  await db?.stop();
});

describe("signing in", () => {
  it("signs in an invited, verified employee and reports their permissions", async () => {
    const email = "invited.admin@alpha.test";
    await invite(alpha, email);

    const attempt = await attemptSignIn(ALPHA_HOST, {
      email,
      subject: `auth0|${randomUUID()}`,
      emailVerified: true,
    });
    expect(attempt.status).toBe(302);
    expect(attempt.location).toBe(`${WEB_URL}/dashboard`);
    expect(attempt.cookie).toMatch(/^erp_session=[A-Za-z0-9_-]{20,}/);
    expect(attempt.cookie).toContain("HttpOnly");
    expect(attempt.cookie).toContain("SameSite=Lax");

    const token = /^erp_session=([^;]+)/.exec(attempt.cookie ?? "")?.[1] ?? "";
    const me = await request(server(app))
      .get("/v1/auth/me")
      .set("Host", ALPHA_HOST)
      .set("Cookie", `erp_session=${token}`);
    expect(me.status).toBe(200);
    expect((me.body as { email: string }).email).toBe(email);
    expect((me.body as { permissions: string[] }).permissions).toContain(
      "admissions.application_review",
    );
    expect((me.body as { permissions: string[] }).permissions).toContain("students.enroll");
  });

  it("activates the invitation on first sign-in", async () => {
    const email = "activation.check@alpha.test";
    await invite(alpha, email);
    await attemptSignIn(ALPHA_HOST, {
      email,
      subject: `auth0|${randomUUID()}`,
      emailVerified: true,
    });
    const check = await withTenantTransaction(appPool, alpha, async (tx) =>
      tx.query<{ status: string }>(
        `SELECT m.status FROM institution_memberships m JOIN users u ON u.id = m.user_id WHERE u.email = $1`,
        [email],
      ),
    );
    expect(check.rows[0]?.status).toBe("active");
  });

  it("refuses an email that has no invitation in this institution", async () => {
    const attempt = await attemptSignIn(ALPHA_HOST, {
      email: "stranger@alpha.test",
      subject: `auth0|${randomUUID()}`,
      emailVerified: true,
    });
    expect(attempt.location).toBe(`${WEB_URL}/login?error=sign_in_failed`);
    expect(attempt.cookie).toBeUndefined();
  });

  it("refuses an invited email that the provider has not verified", async () => {
    const email = "unverified@alpha.test";
    await invite(alpha, email);
    const attempt = await attemptSignIn(ALPHA_HOST, {
      email,
      subject: `auth0|${randomUUID()}`,
      emailVerified: false,
    });
    expect(attempt.location).toBe(`${WEB_URL}/login?error=sign_in_failed`);
    expect(attempt.cookie).toBeUndefined();
  });

  it("refuses an invitation from another institution", async () => {
    const email = "beta.only@beta.test";
    await invite(beta, email);
    const attempt = await attemptSignIn(ALPHA_HOST, {
      email,
      subject: `auth0|${randomUUID()}`,
      emailVerified: true,
    });
    expect(attempt.location).toBe(`${WEB_URL}/login?error=sign_in_failed`);
    expect(attempt.cookie).toBeUndefined();
  });

  it("refuses a second identity for an account that is already linked", async () => {
    const email = "linked.once@alpha.test";
    await invite(alpha, email);
    const first = await attemptSignIn(ALPHA_HOST, {
      email,
      subject: `auth0|first-${randomUUID()}`,
      emailVerified: true,
    });
    expect(first.location).toBe(`${WEB_URL}/dashboard`);
    const second = await attemptSignIn(ALPHA_HOST, {
      email,
      subject: `auth0|second-${randomUUID()}`,
      emailVerified: true,
    });
    expect(second.location).toBe(`${WEB_URL}/login?error=sign_in_failed`);
    expect(second.cookie).toBeUndefined();
  });

  it("refuses a callback that is replayed after it has been used", async () => {
    const email = "replay@alpha.test";
    await invite(alpha, email);
    const attempt = await attemptSignIn(ALPHA_HOST, {
      email,
      subject: `auth0|${randomUUID()}`,
      emailVerified: true,
    });
    expect(attempt.location).toBe(`${WEB_URL}/dashboard`);
    const replay = await request(server(app))
      .get(attempt.callbackPath ?? "/")
      .set("Host", ALPHA_HOST);
    expect(replay.headers.location).toBe(`${WEB_URL}/login?error=sign_in_failed`);
    expect(replay.headers["set-cookie"]).toBeUndefined();
  });

  it("refuses a callback whose state has been changed", async () => {
    const email = "forged.state@alpha.test";
    await invite(alpha, email);
    idp.nextIdentity = { email, subject: `auth0|${randomUUID()}`, emailVerified: true };
    const start = await request(server(app)).get("/v1/auth/login").set("Host", ALPHA_HOST);
    const authorize = await fetch(start.headers.location as string, { redirect: "manual" });
    const back = new URL(authorize.headers.get("location") ?? "");
    back.searchParams.set("state", randomBytes(16).toString("hex"));
    const response = await request(server(app))
      .get(`${back.pathname}${back.search}`)
      .set("Host", ALPHA_HOST);
    expect(response.headers.location).toBe(`${WEB_URL}/login?error=sign_in_failed`);
    expect(response.headers["set-cookie"]).toBeUndefined();
  });

  it("reports sign-in as unavailable when the provider is not configured", async () => {
    const response = await request(server(disabledApp))
      .get("/v1/auth/login")
      .set("Host", ALPHA_HOST);
    expect(response.status).toBe(503);
  });
});

describe("using a session", () => {
  it("refuses a request with no session cookie", async () => {
    const response = await request(server(app)).get("/v1/auth/me").set("Host", ALPHA_HOST);
    expect(response.status).toBe(401);
  });

  it("refuses a malformed cookie value", async () => {
    const response = await request(server(app))
      .get("/v1/auth/me")
      .set("Host", ALPHA_HOST)
      .set("Cookie", "erp_session=not valid!!");
    expect(response.status).toBe(401);
  });

  it("refuses a session from one institution on another institution's host", async () => {
    const user = await signedInUser(
      migrator,
      appPool,
      alpha,
      "cross.host@alpha.test",
      "institution_admin",
    );
    const ok = await request(server(app))
      .get("/v1/auth/me")
      .set("Host", ALPHA_HOST)
      .set("Cookie", user.cookie);
    expect(ok.status).toBe(200);
    const other = await request(server(app))
      .get("/v1/auth/me")
      .set("Host", BETA_HOST)
      .set("Cookie", user.cookie);
    expect(other.status).toBe(401);
  });

  it("refuses an expired session", async () => {
    const user = await signedInUser(
      migrator,
      appPool,
      alpha,
      "expired.session@alpha.test",
      "institution_admin",
    );
    const token = randomBytes(32).toString("base64url");
    await withTenantTransaction(appPool, alpha, async (tx) => {
      await tx.query(
        `INSERT INTO auth_sessions (tenant_id, membership_id, token_hash, created_at, expires_at)
         VALUES ($1,$2,$3, now() - interval '2 hours', now() - interval '1 hour')`,
        [alpha, user.membershipId, createHash("sha256").update(token).digest("hex")],
      );
    });
    const response = await request(server(app))
      .get("/v1/auth/me")
      .set("Host", ALPHA_HOST)
      .set("Cookie", `erp_session=${token}`);
    expect(response.status).toBe(401);
  });

  it("ends the session on logout and refuses it afterwards", async () => {
    const user = await signedInUser(
      migrator,
      appPool,
      alpha,
      "logout.check@alpha.test",
      "institution_admin",
    );
    const out = await request(server(app))
      .post("/v1/auth/logout")
      .set("Host", ALPHA_HOST)
      .set("Cookie", user.cookie)
      .set("X-ERP-Request", "1");
    expect(out.status).toBe(204);
    expect(out.headers["set-cookie"]?.[0]).toContain("Max-Age=0");

    const after = await request(server(app))
      .get("/v1/auth/me")
      .set("Host", ALPHA_HOST)
      .set("Cookie", user.cookie);
    expect(after.status).toBe(401);
  });

  it("refuses logout that lacks the request header", async () => {
    const user = await signedInUser(
      migrator,
      appPool,
      alpha,
      "csrf.check@alpha.test",
      "institution_admin",
    );
    const response = await request(server(app))
      .post("/v1/auth/logout")
      .set("Host", ALPHA_HOST)
      .set("Cookie", user.cookie);
    expect(response.status).toBe(403);
    const still = await request(server(app))
      .get("/v1/auth/me")
      .set("Host", ALPHA_HOST)
      .set("Cookie", user.cookie);
    expect(still.status).toBe(200);
  });

  it("answers an unknown host with 404 and no hint", async () => {
    const response = await request(server(app))
      .get("/v1/auth/login")
      .set("Host", "nobody.example.test");
    expect(response.status).toBe(404);
  });
});
