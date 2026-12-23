import type { Pool, PoolClient } from "pg";

/**
 * Tenant-scoped transactions.
 *
 * Every tenant-owned read or write must run inside withTenantTransaction. It sets the
 * transaction-local setting app.tenant_id (set_config(..., true)), which row-level security
 * reads. Because the setting is local to the transaction, a pooled connection returned to the
 * pool carries no tenant context (docs/engineering/04 §9 item 2).
 *
 * The tenant id must come from a server-side trusted source (authenticated membership or a
 * verified host lookup). Never pass a tenant id taken from a request body or query string.
 */

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class InvalidTenantIdError extends Error {
  constructor() {
    super("tenant id must be a UUID");
    this.name = "InvalidTenantIdError";
  }
}

export function assertTenantId(value: string): string {
  if (!UUID_PATTERN.test(value)) {
    throw new InvalidTenantIdError();
  }
  return value.toLowerCase();
}

export async function withTenantTransaction<T>(
  pool: Pool,
  tenantId: string,
  work: (tx: PoolClient) => Promise<T>,
): Promise<T> {
  const scopedId = assertTenantId(tenantId);
  const client = await pool.connect();
  let releaseError: Error | undefined;

  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [scopedId]);
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      // A connection that cannot roll back must not return to the pool.
      releaseError =
        rollbackError instanceof Error ? rollbackError : new Error(String(rollbackError));
    }
    throw error;
  } finally {
    client.release(releaseError);
  }
}
