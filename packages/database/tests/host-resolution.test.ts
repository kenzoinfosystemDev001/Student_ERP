import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, withTenantTransaction } from "../src/index.js";
import { startTestDatabase, type TestDatabase } from "./harness.js";

/**
 * Pre-login tenant resolution (docs/engineering/04 §2, ADR-012).
 * Only verified hostnames resolve, and the lookup exposes only public fields.
 */

const OPERATOR = "test-operator";
const CORRELATION = "host-resolution";

let db: TestDatabase;
let appPool: pg.Pool;
let platform: pg.Pool;
let alpha: string;
let beta: string;

async function provisionActive(slug: string): Promise<string> {
  const created = await platform.query<{ id: string }>(
    "SELECT provision_tenant($1, $2, $3, $4, $5, $6, $7, $8) AS id",
    [
      slug,
      `Example Institution ${slug}`,
      "Asia/Kolkata",
      "en-IN",
      "INR",
      OPERATOR,
      "host test",
      CORRELATION,
    ],
  );
  const id = created.rows[0]?.id;
  if (id === undefined) throw new Error("provision_tenant returned no id");
  await platform.query("SELECT set_tenant_status($1, 'active', $2, $3, $4)", [
    id,
    OPERATOR,
    "host test",
    CORRELATION,
  ]);
  return id;
}

beforeAll(async () => {
  db = await startTestDatabase();
  appPool = createPool(db.appUrl, 3);
  platform = createPool(db.platformUrl, 1);
  alpha = await provisionActive("host-alpha");
  beta = await provisionActive("host-beta");
}, 180_000);

afterAll(async () => {
  await appPool?.end();
  await platform?.end();
  await db?.stop();
});

describe("hostname resolution before login", () => {
  it("an unverified hostname does not resolve", async () => {
    await withTenantTransaction(appPool, alpha, (tx) =>
      tx.query(
        "INSERT INTO tenant_domains (tenant_id, hostname, verification_status) VALUES ($1, 'portal.alpha.example.edu', 'pending')",
        [alpha],
      ),
    );
    const result = await appPool.query(
      "SELECT * FROM resolve_tenant_by_hostname('portal.alpha.example.edu')",
    );
    expect(result.rowCount).toBe(0);
  });

  it("after verification the hostname resolves to its own tenant with public fields only", async () => {
    await withTenantTransaction(appPool, alpha, (tx) =>
      tx.query(
        "UPDATE tenant_domains SET verification_status = 'verified' WHERE hostname = 'portal.alpha.example.edu'",
      ),
    );
    const result = await appPool.query<Record<string, unknown>>(
      "SELECT * FROM resolve_tenant_by_hostname('PORTAL.alpha.example.edu')",
    );
    expect(result.rows).toHaveLength(1);
    const row = result.rows[0];
    expect(row).toMatchObject({ tenant_id: alpha, status: "active" });
    expect(Object.keys(row ?? {}).sort()).toEqual(["legal_name", "slug", "status", "tenant_id"]);
  });

  it("a second tenant cannot claim a hostname that is already registered", async () => {
    await expect(
      withTenantTransaction(appPool, beta, (tx) =>
        tx.query(
          "INSERT INTO tenant_domains (tenant_id, hostname, verification_status) VALUES ($1, 'portal.alpha.example.edu', 'verified')",
          [beta],
        ),
      ),
    ).rejects.toMatchObject({ code: "23505" });
  });

  it("the runtime role cannot read the tenants table without tenant context", async () => {
    const result = await appPool.query("SELECT id FROM tenants");
    expect(result.rowCount).toBe(0);
  });

  it("resolution by slug returns the tenant for the platform's own subdomain", async () => {
    const result = await appPool.query<{ tenant_id: string }>(
      "SELECT tenant_id FROM resolve_tenant_by_slug('host-beta')",
    );
    expect(result.rows[0]?.tenant_id).toBe(beta);
  });
});

describe("platform audit trail", () => {
  it("records provisioning and lifecycle changes", async () => {
    const result = await platform.query<{ action: string }>(
      "SELECT action FROM platform_audit_logs WHERE target_tenant_id = $1 ORDER BY occurred_at",
      [alpha],
    );
    expect(result.rows.map((row) => row.action)).toEqual([
      "tenant.provisioned",
      "tenant.status_changed",
    ]);
  });

  it("the audit log cannot be updated or deleted", async () => {
    await expect(platform.query("DELETE FROM platform_audit_logs")).rejects.toMatchObject({
      code: "42501",
    });
    await expect(
      platform.query("UPDATE platform_audit_logs SET reason = 'x'"),
    ).rejects.toMatchObject({
      code: "42501",
    });
  });
});
