import type { Pool } from "pg";

/**
 * Resolves the tenant for a request from its Host header, before any tenant context exists.
 *
 * Only verified hostnames resolve (see erp_private.resolve_tenant_by_hostname). The result is
 * the public profile of the tenant and nothing else. The Host header is the only input: no
 * other request header or parameter can choose a tenant (see docs/engineering/04 §2).
 */

export interface ResolvedTenant {
  readonly id: string;
  readonly slug: string;
  readonly legalName: string;
  readonly status: string;
}

const HOSTNAME =
  /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;

/** Strips any port and lower-cases the host. Returns null for anything that is not a plain hostname. */
export function normaliseHost(rawHost: string | undefined): string | null {
  if (rawHost === undefined || rawHost.length === 0) return null;
  const withoutPort = rawHost.replace(/:\d{1,5}$/, "").toLowerCase();
  return HOSTNAME.test(withoutPort) ? withoutPort : null;
}

export async function resolveTenantByHost(
  pool: Pool,
  rawHost: string | undefined,
): Promise<ResolvedTenant | null> {
  const host = normaliseHost(rawHost);
  if (host === null) return null;
  const result = await pool.query<{
    tenant_id: string;
    slug: string;
    legal_name: string;
    status: string;
  }>("SELECT tenant_id, slug, legal_name, status FROM erp_private.resolve_tenant_by_hostname($1)", [
    host,
  ]);
  const row = result.rows[0];
  if (row === undefined) return null;
  return { id: row.tenant_id, slug: row.slug, legalName: row.legal_name, status: row.status };
}
