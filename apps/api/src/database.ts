import { createPool } from "@erp/database";
import type { Pool } from "pg";

export const DATABASE_POOL = Symbol("DATABASE_POOL");
/** Sign-in settings, or null when the identity provider is not configured. */
export const AUTH_SETTINGS = Symbol("AUTH_SETTINGS");
/** Base URL of the web application, used for post-sign-in redirects. */
export const WEB_URL = Symbol("WEB_URL");

/** Runtime pool. It connects as erp_app (no BYPASSRLS, not an owner), so RLS applies to every query. */
export function buildPool(databaseUrl: string, max: number): Pool {
  return createPool(databaseUrl, max);
}
