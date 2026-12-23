import pg from "pg";

/**
 * Database pool factory. One pool per process and role; modules never create their own.
 * Connection strings are passed in from validated configuration and are never logged.
 */
export function createPool(connectionString: string, max: number): pg.Pool {
  return new pg.Pool({
    connectionString,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 30_000,
    application_name: "erp-app",
  });
}
