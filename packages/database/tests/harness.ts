import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { loadMigrations, runMigrations } from "../src/migrate.js";

/**
 * Test harness: a throwaway PostgreSQL 17 cluster per test file.
 *
 * - Runs the real bootstrap script and the real migrations, as the real roles.
 * - Passwords are random per run and live only in memory. Nothing is written to the repo.
 * - Never touches a configured or shared database.
 */

export interface TestDatabase {
  readonly migratorUrl: string;
  readonly appUrl: string;
  readonly platformUrl: string;
  stop(): Promise<void>;
}

const BOOTSTRAP_SQL = fileURLToPath(
  new URL("../../../infrastructure/database/bootstrap-roles.sql", import.meta.url),
);
const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations", import.meta.url));
const DB_NAME = "erp_test";

function secret(): string {
  return randomBytes(24).toString("hex");
}

/**
 * Asks the OS for a port that is free right now. A fixed random range let two test files pick
 * the same port in parallel runs, so one file could connect to another file's database server.
 */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.unref();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (address === null || typeof address === "string") {
        probe.close();
        reject(new Error("could not reserve a port"));
        return;
      }
      const { port } = address;
      probe.close(() => {
        resolve(port);
      });
    });
  });
}

export async function startTestDatabase(): Promise<TestDatabase> {
  const root = await mkdtemp(join(tmpdir(), "erp-pg-"));
  const port = await freePort();
  const adminPassword = secret();
  const migratorPassword = secret();
  const appPassword = secret();
  const platformPassword = secret();

  const server = new EmbeddedPostgres({
    databaseDir: join(root, "data"),
    user: "postgres",
    password: adminPassword,
    port,
    persistent: false,
    onLog: () => undefined,
    onError: () => undefined,
  });

  await server.initialise();
  await server.start();

  const stop = async (): Promise<void> => {
    await server.stop();
    await rm(root, { recursive: true, force: true });
  };

  try {
    const admin = new pg.Client({
      host: "127.0.0.1",
      port,
      user: "postgres",
      password: adminPassword,
      database: "postgres",
    });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${DB_NAME}`);
    await admin.end();

    const db = new pg.Client({
      host: "127.0.0.1",
      port,
      user: "postgres",
      password: adminPassword,
      database: DB_NAME,
    });
    await db.connect();
    await db.query(await readFile(BOOTSTRAP_SQL, "utf8"));
    await db.query(`ALTER ROLE erp_migrator LOGIN PASSWORD '${migratorPassword}'`);
    await db.query(`ALTER ROLE erp_app LOGIN PASSWORD '${appPassword}'`);
    await db.query(`ALTER ROLE erp_platform_admin LOGIN PASSWORD '${platformPassword}'`);
    await db.end();

    const migrator = new pg.Pool({
      host: "127.0.0.1",
      port,
      user: "erp_migrator",
      password: migratorPassword,
      database: DB_NAME,
      max: 1,
    });
    const client = await migrator.connect();
    try {
      await runMigrations(client, await loadMigrations(MIGRATIONS_DIR));
    } finally {
      client.release();
      await migrator.end();
    }
  } catch (error) {
    await stop();
    throw error;
  }

  const base = `127.0.0.1:${String(port)}/${DB_NAME}`;
  return {
    migratorUrl: `postgresql://erp_migrator:${migratorPassword}@${base}`,
    appUrl: `postgresql://erp_app:${appPassword}@${base}`,
    platformUrl: `postgresql://erp_platform_admin:${platformPassword}@${base}`,
    stop,
  };
}
