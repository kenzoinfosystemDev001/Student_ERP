import { createPool } from "../pool.js";
import { withTenantTransaction } from "../tenant-context.js";
import { SYSTEM_ROLES } from "../permissions.js";

/**
 * Development seed. Idempotent: re-running changes nothing.
 * Refuses to run when NODE_ENV is production. It contains no credentials; the
 * connection strings come from the environment and are never printed.
 */

const SEED_SLUG = "dev-institute";
const OPERATOR = "dev-seed";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(`${name} is not set`);
  }
  return value;
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("seed refuses to run when NODE_ENV=production");
  }
  const platformUrl = requireEnv("PLATFORM_DATABASE_URL");
  const appUrl = requireEnv("DATABASE_URL");

  const platform = createPool(platformUrl, 1);
  const app = createPool(appUrl, 2);
  try {
    const existing = await app.query<{ tenant_id: string }>(
      "SELECT tenant_id FROM erp_private.resolve_tenant_by_slug($1)",
      [SEED_SLUG],
    );
    let tenantId = existing.rows[0]?.tenant_id;

    if (tenantId === undefined) {
      const created = await platform.query<{ id: string }>(
        "SELECT erp_private.provision_tenant($1, $2, $3, $4, $5, $6, $7, $8) AS id",
        [
          SEED_SLUG,
          "Development Institute",
          "Asia/Kolkata",
          "en-IN",
          "INR",
          OPERATOR,
          "development seed",
          "dev-seed",
        ],
      );
      tenantId = created.rows[0]?.id;
      if (tenantId === undefined) throw new Error("provision_tenant returned no id");
      await platform.query("SELECT erp_private.set_tenant_status($1, 'active', $2, $3, $4)", [
        tenantId,
        OPERATOR,
        "development seed",
        "dev-seed",
      ]);
      console.info("created development tenant");
    } else {
      console.info("development tenant already exists");
    }

    await withTenantTransaction(app, tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO campuses (tenant_id, code, name)
         VALUES ($1, 'MAIN', 'Main Campus')
         ON CONFLICT (tenant_id, code) DO NOTHING`,
        [tenantId],
      );
      await tx.query(
        `INSERT INTO departments (tenant_id, campus_id, code, name)
         SELECT $1, c.id, 'CSE', 'Computer Science'
           FROM campuses c WHERE c.tenant_id = $1 AND c.code = 'MAIN'
         ON CONFLICT (tenant_id, campus_id, code) DO NOTHING`,
        [tenantId],
      );
      for (const hostname of ["localhost", "dev.localhost"]) {
        await tx.query(
          `INSERT INTO tenant_domains (tenant_id, hostname, verification_status)
           VALUES ($1, $2, 'verified')
           ON CONFLICT (hostname) DO NOTHING`,
          [tenantId, hostname],
        );
      }
      await tx.query(
        `INSERT INTO academic_years (tenant_id, code, starts_on, ends_on, status)
         VALUES ($1, '2026-27', '2026-07-01', '2027-06-30', 'planned')
         ON CONFLICT (tenant_id, code) DO NOTHING`,
        [tenantId],
      );
    });
    for (const role of SYSTEM_ROLES) {
      await platform.query("SELECT erp_private.provision_system_role($1, $2, $3, $4::text[])", [
        tenantId,
        role.code,
        role.name,
        [...role.permissions],
      ]);
    }
    console.info(`system roles provisioned: ${String(SYSTEM_ROLES.length)}`);
    console.info("seed complete: campus MAIN, department CSE, academic year 2026-27");
  } finally {
    await platform.end();
    await app.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "unknown seed error";
  console.error(`seed failed: ${message}`);
  process.exitCode = 1;
});
