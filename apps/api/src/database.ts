import { createPool } from "@erp/database";
import type { Pool } from "pg";

export const DATABASE_POOL = Symbol("DATABASE_POOL");

/** Runtime pool. It connects as erp_app (no BYPASSRLS, not an owner), so RLS applies to every query. */
export function buildPool(databaseUrl: string, max: number): Pool {
  return createPool(databaseUrl, max);
}
