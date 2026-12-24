import pg from "pg";
import { checkPasswordPolicy, hashPassword } from "../password.js";

/**
 * Sets the first sign-in password for a person already invited to an institution. The database
 * function refuses to replace an existing password, so this cannot reset an account.
 *
 * Usage (from packages/database), with the password in an environment variable so it never
 * appears on the command line or in a log:
 *   ERP_PASSWORD='choose-a-long-passphrase' node --env-file=../../.env dist/cli/set-password.js \
 *     --tenant dev-institute --email name@example.com
 *
 * Runs as the runtime role (DATABASE_URL). It never prints the password or a connection string.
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

  const url = process.env["DATABASE_URL"];
  if (url === undefined || url.length === 0) throw new Error("DATABASE_URL is not set");

  const pool = new pg.Pool({ connectionString: url, max: 1 });
  try {
    const hash = await hashPassword(password);
    const result = await pool.query<{ set: boolean }>(
      "SELECT erp_private.set_initial_password($1, $2, $3) AS set",
      [slug, email, hash],
    );
    if (result.rows[0]?.set !== true) {
      throw new Error(
        "no password was set: the account must be invited to this institution and must not have a password yet",
      );
    }
    console.log(`password set for ${email} at ${slug}`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "could not set the password");
  process.exitCode = 1;
});
