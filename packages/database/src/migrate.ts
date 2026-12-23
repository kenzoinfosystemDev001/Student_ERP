import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { PoolClient } from "pg";

/**
 * Forward-only SQL migration runner.
 *
 * - Files are applied in lexicographic order of their names (0001_..., 0002_...).
 * - Each file runs in its own transaction, together with its history row.
 * - A file that changed after it was applied is an error. Applied migrations are never edited;
 *   a fix is a new migration (docs/engineering/05 §7, 08 §6).
 * - Connect with the migration (owner) role only. The runtime role must not own tables.
 */

export interface MigrationFile {
  readonly name: string;
  readonly sql: string;
  readonly checksum: string;
}

export interface MigrationResult {
  readonly applied: readonly string[];
  readonly skipped: readonly string[];
}

const FILE_PATTERN = /^\d{4}_[a-z0-9_]+\.sql$/;

export async function loadMigrations(directory: string): Promise<MigrationFile[]> {
  const entries = await readdir(directory);
  const names = entries.filter((entry) => FILE_PATTERN.test(entry)).sort();

  const files: MigrationFile[] = [];
  for (const name of names) {
    const sql = await readFile(join(directory, name), "utf8");
    files.push({ name, sql, checksum: sha256(sql) });
  }
  return files;
}

export async function runMigrations(
  client: PoolClient,
  migrations: readonly MigrationFile[],
): Promise<MigrationResult> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name       text PRIMARY KEY,
      checksum   text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  const existing = await client.query<{ name: string; checksum: string }>(
    "SELECT name, checksum FROM schema_migrations",
  );
  const recorded = new Map(existing.rows.map((row) => [row.name, row.checksum]));

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const migration of migrations) {
    const previous = recorded.get(migration.name);
    if (previous !== undefined) {
      if (previous !== migration.checksum) {
        throw new Error(
          `Migration ${migration.name} was modified after it was applied. Add a new migration instead.`,
        );
      }
      skipped.push(migration.name);
      continue;
    }

    await client.query("BEGIN");
    try {
      await client.query(migration.sql);
      await client.query("INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)", [
        migration.name,
        migration.checksum,
      ]);
      await client.query("COMMIT");
      applied.push(migration.name);
    } catch (error) {
      await client.query("ROLLBACK");
      throw new Error(`Migration ${migration.name} failed and was rolled back.`, { cause: error });
    }
  }

  return { applied, skipped };
}

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}
