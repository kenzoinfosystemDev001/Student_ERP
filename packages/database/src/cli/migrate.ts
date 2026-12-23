import { fileURLToPath } from "node:url";
import pg from "pg";
import { loadMigrations, runMigrations } from "../migrate.js";

/**
 * Migration command. Uses MIGRATION_DATABASE_URL (owner role) only. Prints migration names and
 * counts; never prints the connection string.
 */
async function main(): Promise<void> {
  const url = process.env["MIGRATION_DATABASE_URL"];
  if (url === undefined || url.length === 0) {
    throw new Error("MIGRATION_DATABASE_URL is not set");
  }

  const directory = fileURLToPath(new URL("../../migrations", import.meta.url));
  const migrations = await loadMigrations(directory);

  const pool = new pg.Pool({ connectionString: url, max: 1, application_name: "erp-migrate" });
  const client = await pool.connect();
  try {
    const result = await runMigrations(client, migrations);
    for (const name of result.applied) {
      console.info(`applied ${name}`);
    }
    console.info(
      `done: ${String(result.applied.length)} applied, ${String(result.skipped.length)} already applied`,
    );
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "unknown migration error";
  console.error(message);
  process.exitCode = 1;
});
