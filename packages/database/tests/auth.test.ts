import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, withTenantTransaction } from "../src/index.js";
import { startTestDatabase, type TestDatabase } from "./harness.js";

/**
 * Authentication sessions and login identity linking (migration 0005). Real PostgreSQL, runtime
 * role (erp_app). Rules are enforced in the database, not in mocks.
 */

const OPERATOR = "auth-test";
const CORRELATION = "auth-tests";

let db: TestDatabase;
let platform: pg.Pool;
let appPool: pg.Pool;

const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");

async function provisionActive(slug: string): Promise<string> {
  const created = await platform.query<{ id: string }>(
    "SELECT provision_tenant($1,$2,$3,$4,$5,$6,$7,$8) AS id",
    [slug, `Auth ${slug}`, "Asia/Kolkata", "en-IN", "INR", OPERATOR, "auth test", CORRELATION],
  );
  const id = created.rows[0]?.id;
  if (id === undefined) throw new Error("provision_tenant returned no id");
  await platform.query("SELECT set_tenant_status($1,'active',$2,$3,$4)", [
    id,
    OPERATOR,
    "auth test",
    CORRELATION,
  ]);
  return id;
}

function inTenant<T>(tenantId: string, work: (tx: pg.PoolClient) => Promise<T>): Promise<T> {
  return withTenantTransaction(appPool, tenantId, work);
}

async function expectCode(work: Promise<unknown>, code: string): Promise<void> {
  try {
    await work;
  } catch (err) {
    expect((err as { code?: string }).code).toBe(code);
    return;
  }
  throw new Error(`expected SQLSTATE ${code}, but the operation succeeded`);
}

/** Creates a global user and an invitation in one tenant. Returns the ids. */
async function invite(
  tenantId: string,
  email: string,
  membershipStatus = "invited",
): Promise<{ userId: string; membershipId: string }> {
  const userId = randomUUID();
  const membershipId = randomUUID();
  await inTenant(tenantId, async (tx) => {
    await tx.query(
      "INSERT INTO users (id, email, display_name, status) VALUES ($1,$2,$3,'invited')",
      [userId, email, email],
    );
    await tx.query(
      "INSERT INTO institution_memberships (id, tenant_id, user_id, status) VALUES ($1,$2,$3,$4)",
      [membershipId, tenantId, userId, membershipStatus],
    );
  });
  return { userId, membershipId };
}

interface LinkRow {
  user_id: string;
  membership_id: string;
}

async function link(tenantId: string, email: string, subject: string): Promise<LinkRow[]> {
  const result = await appPool.query<LinkRow>(
    "SELECT * FROM erp_private.link_login_identity($1,$2,$3)",
    [tenantId, email, subject],
  );
  return result.rows;
}

let tenantA: string;
let tenantB: string;

beforeAll(async () => {
  db = await startTestDatabase();
  platform = createPool(db.platformUrl, 2);
  appPool = createPool(db.appUrl, 6);
  tenantA = await provisionActive("auth-a");
  tenantB = await provisionActive("auth-b");
});

afterAll(async () => {
  await appPool?.end();
  await platform?.end();
  await db?.stop();
});

describe("session storage rules", () => {
  it("stores only a SHA-256 hash of the session token", async () => {
    const { membershipId } = await invite(tenantA, "hash.check@example.test", "active");
    await inTenant(tenantA, async (tx) => {
      await tx.query(
        "INSERT INTO auth_sessions (tenant_id, membership_id, token_hash, expires_at) VALUES ($1,$2,$3, now() + interval '1 hour')",
        [tenantA, membershipId, sha256("raw-token-value")],
      );
    });
    await expectCode(
      inTenant(tenantA, (tx) =>
        tx.query(
          "INSERT INTO auth_sessions (tenant_id, membership_id, token_hash, expires_at) VALUES ($1,$2,$3, now() + interval '1 hour')",
          [tenantA, membershipId, "not-a-sha256-hash"],
        ),
      ),
      "23514",
    );
  });

  it("rejects a session that expires before it starts", async () => {
    const { membershipId } = await invite(tenantA, "expiry.check@example.test", "active");
    await expectCode(
      inTenant(tenantA, (tx) =>
        tx.query(
          "INSERT INTO auth_sessions (tenant_id, membership_id, token_hash, expires_at) VALUES ($1,$2,$3, now() - interval '1 hour')",
          [tenantA, membershipId, sha256("expired")],
        ),
      ),
      "23514",
    );
  });

  it("hides one institution's sessions from another institution", async () => {
    const { membershipId } = await invite(tenantA, "isolate.session@example.test", "active");
    const tokenHash = sha256("isolated-token");
    await inTenant(tenantA, (tx) =>
      tx.query(
        "INSERT INTO auth_sessions (tenant_id, membership_id, token_hash, expires_at) VALUES ($1,$2,$3, now() + interval '1 hour')",
        [tenantA, membershipId, tokenHash],
      ),
    );
    const fromB = await inTenant(tenantB, (tx) =>
      tx.query("SELECT id FROM auth_sessions WHERE token_hash = $1", [tokenHash]),
    );
    expect(fromB.rows).toHaveLength(0);
    const fromA = await inTenant(tenantA, (tx) =>
      tx.query("SELECT id FROM auth_sessions WHERE token_hash = $1", [tokenHash]),
    );
    expect(fromA.rows).toHaveLength(1);
  });

  it("refuses to store a session for another institution's membership", async () => {
    const { membershipId } = await invite(tenantA, "cross.session@example.test", "active");
    await expectCode(
      inTenant(tenantB, (tx) =>
        tx.query(
          "INSERT INTO auth_sessions (tenant_id, membership_id, token_hash, expires_at) VALUES ($1,$2,$3, now() + interval '1 hour')",
          [tenantB, membershipId, sha256("cross")],
        ),
      ),
      "23503",
    );
  });

  it("refuses login requests that expire before they start", async () => {
    await expectCode(
      inTenant(tenantA, (tx) =>
        tx.query(
          "INSERT INTO auth_login_requests (tenant_id, state_hash, nonce, code_verifier, expires_at) VALUES ($1,$2,'n','v', now() - interval '1 minute')",
          [tenantA, sha256("state-old")],
        ),
      ),
      "23514",
    );
  });
});

describe("linking a verified sign-in to an invitation", () => {
  it("links an invited user in the same institution and activates the invitation", async () => {
    const email = "invited.staff@example.test";
    const { userId, membershipId } = await invite(tenantA, email);
    const rows = await link(tenantA, email, "auth0|subject-1");
    expect(rows).toEqual([{ user_id: userId, membership_id: membershipId }]);

    const check = await inTenant(tenantA, (tx) =>
      tx.query<{ status: string; external_subject: string }>(
        "SELECT u.status, u.external_subject FROM users u WHERE u.id = $1",
        [userId],
      ),
    );
    expect(check.rows[0]).toEqual({ status: "active", external_subject: "auth0|subject-1" });
  });

  it("refuses to link an email that has no invitation in this institution", async () => {
    const email = "other.institution@example.test";
    await invite(tenantB, email);
    const rows = await link(tenantA, email, "auth0|subject-2");
    expect(rows).toHaveLength(0);
  });

  it("refuses an unknown email", async () => {
    const rows = await link(tenantA, "nobody.here@example.test", "auth0|subject-3");
    expect(rows).toHaveLength(0);
  });

  it("refuses a suspended membership", async () => {
    const email = "suspended.staff@example.test";
    await invite(tenantA, email, "suspended");
    const rows = await link(tenantA, email, "auth0|subject-4");
    expect(rows).toHaveLength(0);
  });

  it("refuses a different identity for an account already linked", async () => {
    const email = "linked.once@example.test";
    await invite(tenantA, email);
    await link(tenantA, email, "auth0|first-identity");
    await expectCode(link(tenantA, email, "auth0|second-identity"), "42501");
  });

  it("allows the same identity to sign in again", async () => {
    const email = "returning.user@example.test";
    const { membershipId } = await invite(tenantA, email);
    await link(tenantA, email, "auth0|returning");
    const rows = await link(tenantA, email, "auth0|returning");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.membership_id).toBe(membershipId);
  });

  it("refuses an empty identity subject", async () => {
    const email = "empty.subject@example.test";
    await invite(tenantA, email);
    const rows = await link(tenantA, email, "");
    expect(rows).toHaveLength(0);
  });
});
