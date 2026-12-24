import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadMigrations, runMigrations } from "../src/migrate.js";
import { startTestDatabase, type TestDatabase } from "./harness.js";

/**
 * Migration governance and catalog checks: what the database actually contains after migration.
 * These verify the schema, not just that migration files exist (docs/engineering/08 §6).
 */

const TENANT_OWNED = [
  "tenant_domains",
  "tenant_features",
  "tenant_settings",
  "tenant_subscriptions",
  "campuses",
  "departments",
  "academic_years",
  "idempotency_keys",
  "outbox_events",
  "processed_events",
  "tenants",
];

let db: TestDatabase;
let migrator: pg.Pool;

beforeAll(async () => {
  db = await startTestDatabase();
  migrator = new pg.Pool({ connectionString: db.migratorUrl, max: 2 });
}, 180_000);

afterAll(async () => {
  await migrator?.end();
  await db?.stop();
});

describe("migration history", () => {
  it("records exactly the nine migrations in order", async () => {
    const result = await migrator.query<{ name: string }>(
      "SELECT name FROM schema_migrations ORDER BY name",
    );
    expect(result.rows.map((row) => row.name)).toEqual([
      "0001_tenancy_foundation.sql",
      "0002_row_level_security.sql",
      "0003_identity_and_authorization.sql",
      "0004_admissions_and_sis.sql",
      "0005_authentication_sessions.sql",
      "0006_application_details.sql",
      "0007_academic_structure.sql",
      "0008_password_sign_in.sql",
      "0009_initial_password.sql",
    ]);
  });

  it("re-running migrations applies nothing new", async () => {
    const directory = fileURLToPath(new URL("../migrations", import.meta.url));
    const files = await loadMigrations(directory);
    const client = await migrator.connect();
    try {
      const result = await runMigrations(client, files);
      expect(result.applied).toEqual([]);
      expect(result.skipped).toHaveLength(9);
    } finally {
      client.release();
    }
  });

  it("refuses to run when an applied migration has been modified", async () => {
    const directory = fileURLToPath(new URL("../migrations", import.meta.url));
    const files = await loadMigrations(directory);
    const tampered = files.map((file) =>
      file.name === "0001_tenancy_foundation.sql" ? { ...file, checksum: "0".repeat(64) } : file,
    );
    const client = await migrator.connect();
    try {
      await expect(runMigrations(client, tampered)).rejects.toThrow(
        /modified after it was applied/,
      );
    } finally {
      client.release();
    }
  });
});

describe("schema contents", () => {
  it("row-level security is enabled and forced on every tenant-owned table", async () => {
    const result = await migrator.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relname = ANY($1::text[])`,
      [TENANT_OWNED],
    );
    expect(result.rows).toHaveLength(TENANT_OWNED.length);
    for (const row of result.rows) {
      expect(row.relrowsecurity, `${row.relname} RLS enabled`).toBe(true);
      expect(row.relforcerowsecurity, `${row.relname} RLS forced`).toBe(true);
    }
  });

  it("every tenant-owned table other than tenants carries a tenant_id column", async () => {
    const result = await migrator.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name = 'tenant_id' AND table_name = ANY($1::text[])`,
      [TENANT_OWNED.filter((name) => name !== "tenants")],
    );
    expect(result.rows.map((row) => row.table_name).sort()).toEqual(
      TENANT_OWNED.filter((name) => name !== "tenants").sort(),
    );
  });

  it("composite tenant-safe foreign key and uniqueness constraints exist", async () => {
    const result = await migrator.query<{ conname: string }>(
      "SELECT conname FROM pg_constraint WHERE conname = ANY($1::text[])",
      [
        [
          "fk_departments_campus_same_tenant",
          "uq_campuses_tenant_code",
          "uq_departments_campus_code",
          "uq_tenant_domains_hostname",
          "uq_tenants_slug",
          "uq_idempotency_keys_scope",
        ],
      ],
    );
    expect(result.rows.map((row) => row.conname).sort()).toHaveLength(6);
  });

  it("the supporting tenant-leading indexes exist", async () => {
    const result = await migrator.query<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname = ANY($1::text[])",
      [["ix_departments_tenant_status", "ix_campuses_tenant_status", "ix_outbox_events_pending"]],
    );
    expect(result.rows).toHaveLength(3);
  });
});

describe("database roles", () => {
  it("the runtime role has no superuser, no BYPASSRLS, and owns no tables", async () => {
    const attrs = await migrator.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'erp_app'",
    );
    expect(attrs.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });

    const owned = await migrator.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner
       WHERE r.rolname = 'erp_app'`,
    );
    expect(owned.rows[0]?.n).toBe(0);
  });

  it("the only BYPASSRLS role is the non-login function owner", async () => {
    const result = await migrator.query<{ rolname: string; rolcanlogin: boolean }>(
      "SELECT rolname, rolcanlogin FROM pg_roles WHERE rolbypassrls AND rolname LIKE 'erp%'",
    );
    expect(result.rows).toEqual([{ rolname: "erp_lookup", rolcanlogin: false }]);
  });

  it("privileged functions are owned by the non-login role, not the migrator", async () => {
    const result = await migrator.query<{ proname: string; owner: string }>(
      `SELECT p.proname, r.rolname AS owner
       FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
       WHERE p.proname IN ('provision_tenant', 'set_tenant_status', 'resolve_tenant_by_hostname', 'app_tenant_is_active')`,
    );
    expect(result.rows).toHaveLength(4);
    for (const row of result.rows) {
      expect(row.owner, row.proname).toBe("erp_lookup");
    }
  });
});
