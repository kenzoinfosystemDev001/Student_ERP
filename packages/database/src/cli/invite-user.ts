import { createPool } from "../pool.js";
import { withTenantTransaction } from "../tenant-context.js";
import { SYSTEM_ROLES } from "../permissions.js";

/**
 * Invites a person to an institution with one of the system roles. The invitation is linked to
 * their identity the first time they sign in with that verified email address.
 *
 * Usage (from packages/database):
 *   node dist/cli/invite-user.js --tenant dev-institute --email name@example.com \
 *     --name "Full Name" --role institution_admin
 *
 * Runs as the runtime role (DATABASE_URL). It cannot grant more than the role allows, and it
 * never prints a connection string.
 */

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{1,62}$/;

function readArgs(argv: readonly string[]): Map<string, string> {
  const args = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (key === undefined || !key.startsWith("--") || value === undefined) {
      throw new Error("arguments are --tenant, --email, --name and --role, each with a value");
    }
    args.set(key.slice(2), value);
  }
  return args;
}

function required(args: Map<string, string>, key: string): string {
  const value = args.get(key)?.trim();
  if (value === undefined || value.length === 0) throw new Error(`--${key} is required`);
  return value;
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_PRODUCTION_INVITE !== "yes") {
    throw new Error(
      "invite-user refuses to run when NODE_ENV=production without ALLOW_PRODUCTION_INVITE=yes",
    );
  }
  const args = readArgs(process.argv.slice(2));
  const slug = required(args, "tenant");
  const email = required(args, "email").toLowerCase();
  const name = required(args, "name");
  const roleCode = required(args, "role");

  if (!SLUG.test(slug)) throw new Error("--tenant is not a valid institution slug");
  if (!EMAIL.test(email) || email.length > 254) throw new Error("--email is not a valid address");
  if (name.length > 200) throw new Error("--name is too long");
  if (!SYSTEM_ROLES.some((role) => role.code === roleCode)) {
    throw new Error(`--role must be one of: ${SYSTEM_ROLES.map((role) => role.code).join(", ")}`);
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl.trim() === "") {
    throw new Error("DATABASE_URL is not set");
  }
  const pool = createPool(databaseUrl, 1);
  try {
    const found = await pool.query<{ tenant_id: string }>(
      "SELECT tenant_id FROM erp_private.resolve_tenant_by_slug($1)",
      [slug],
    );
    const tenantId = found.rows[0]?.tenant_id;
    if (tenantId === undefined) throw new Error("no institution has that slug");

    await withTenantTransaction(pool, tenantId, async (tx) => {
      const role = await tx.query<{ id: string }>(
        "SELECT id FROM roles WHERE tenant_id = $1 AND code = $2 AND status = 'active'",
        [tenantId, roleCode],
      );
      const roleId = role.rows[0]?.id;
      if (roleId === undefined) {
        throw new Error(
          "the role has not been provisioned for this institution; run the seed first",
        );
      }

      const user = await tx.query<{ id: string }>(
        "SELECT erp_private.find_or_invite_user($1, $2) AS id",
        [email, name],
      );
      const userId = user.rows[0]?.id;
      if (userId === undefined) throw new Error("could not create the user");

      let membership = await tx.query<{ id: string }>(
        `INSERT INTO institution_memberships (tenant_id, user_id, status)
         VALUES ($1, $2, 'invited')
         ON CONFLICT (tenant_id, user_id) DO NOTHING
         RETURNING id`,
        [tenantId, userId],
      );
      if (membership.rows[0] === undefined) {
        membership = await tx.query<{ id: string }>(
          "SELECT id FROM institution_memberships WHERE tenant_id = $1 AND user_id = $2",
          [tenantId, userId],
        );
      }
      const membershipId = membership.rows[0]?.id;
      if (membershipId === undefined) throw new Error("could not create the membership");

      await tx.query(
        `INSERT INTO role_assignments (tenant_id, membership_id, role_id, scope_type)
         VALUES ($1, $2, $3, 'institution')
         ON CONFLICT DO NOTHING`,
        [tenantId, membershipId, roleId],
      );
      await tx.query(
        `INSERT INTO institution_audit_events (tenant_id, action, target_type, target_id, outcome, metadata)
         VALUES ($1, 'access.user_invited', 'institution_membership', $2, 'success', $3::jsonb)`,
        [tenantId, membershipId, JSON.stringify({ role: roleCode, source: "invite-user cli" })],
      );
    });
    console.info(`invited ${email} to ${slug} as ${roleCode}`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "unknown error";
  console.error(`invite failed: ${message}`);
  process.exitCode = 1;
});
