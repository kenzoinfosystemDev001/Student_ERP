import pg from "pg";
import { checkPasswordPolicy, hashPassword } from "../password.js";

/**
 * Sets the sign-in password for a person who is already invited to an institution. An invited
 * account becomes active once it has a password.
 *
 * Usage (from packages/database), with the password in an environment variable so it never
 * appears on the command line or in a log:
 *   ERP_PASSWORD='choose-a-long-passphrase' node dist/cli/set-password.js \
 *     --tenant dev-institute --email name@example.com
 *
 * Runs as the migration role (MIGRATION_DATABASE_URL), because it writes the account row. It never
 * prints the password or a connection string.
 */

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{1,62}$/;

function readArgs(argv: readonly string[]): Map<string, string> {
  const args = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (key === undefined || !key.startsWith("--") || value === undefined) {
      throw new Error("arguments are --tenant and --email, each with a value");
    }
    args.set(key.slice(2), value);
  }
  return args;
}

async function main(): Promise<void> {
  const args = readArgs(process.argv.slice(2));
  const slug = args.get("tenant")?.trim() ?? "";
  const email = (args.get("email") ?? "").trim().toLowerCase();
  if (!SLUG.test(slug)) throw new Error("--tenant must be the institution's slug");
  if (!EMAIL.test(email)) throw new Error("--email must be a valid email address");

  const password = process.env["ERP_PASSWORD"] ?? "";
  const problem = checkPasswordPolicy(password);
  if (problem !== null) throw new Error(problem);

  const url = process.env["MIGRATION_DATABASE_URL"];
  if (url === undefined || url.length === 0) throw new Error("MIGRATION_DATABASE_URL is not set");

  const pool = new pg.Pool({ connectionString: url, max: 1 });
  try {
    const found = await pool.query<{ user_id: string; tenant_id: string }>(
      `SELECT u.id AS user_id, t.id AS tenant_id
         FROM users u
         JOIN institution_memberships m ON m.user_id = u.id
         JOIN tenants t ON t.id = m.tenant_id
        WHERE u.email = $1 AND t.slug = $2`,
      [email, slug],
    );
    const row = found.rows[0];
    if (row === undefined) {
      throw new Error(
        "no account for this email at this institution; invite it first with npm run invite",
      );
    }
    const hash = await hashPassword(password);
    await pool.query(
      `UPDATE users
          SET password_hash = $2, password_updated_at = now(), failed_sign_ins = 0, locked_until = NULL,
              status = CASE WHEN status = 'invited' THEN 'active' ELSE status END
        WHERE id = $1`,
      [row.user_id, hash],
    );
    await pool.query(
      "UPDATE institution_memberships SET status = 'active' WHERE user_id = $1 AND tenant_id = $2 AND status = 'invited'",
      [row.user_id, row.tenant_id],
    );
    console.log(`password set for ${email} at ${slug}`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "could not set the password");
  process.exitCode = 1;
});
