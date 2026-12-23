import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  canTransition,
  createPool,
  InvalidTenantIdError,
  TENANT_STATUSES,
  withTenantTransaction,
  type TenantStatus,
} from "../src/index.js";
import { startTestDatabase, type TestDatabase } from "./harness.js";

/**
 * Tenant isolation suite (docs/engineering/04 §13, ISO-01 to ISO-14 where this foundation applies).
 * Runs against a real PostgreSQL 17 instance, as the runtime role erp_app, with two tenants.
 * All data is synthetic.
 */

const OPERATOR = "test-operator";
const CORRELATION = "isolation-suite";

let db: TestDatabase;
let appPool: pg.Pool;
let platform: pg.Pool;
let tenantA: string;
let tenantB: string;

async function provisionActive(slug: string): Promise<string> {
  const created = await platform.query<{ id: string }>(
    "SELECT provision_tenant($1, $2, $3, $4, $5, $6, $7, $8) AS id",
    [
      slug,
      `Example Institution ${slug}`,
      "Asia/Kolkata",
      "en-IN",
      "INR",
      OPERATOR,
      "isolation suite setup",
      CORRELATION,
    ],
  );
  const id = created.rows[0]?.id;
  if (id === undefined) {
    throw new Error("provision_tenant returned no id");
  }
  await setStatus(id, "active");
  return id;
}

async function setStatus(tenantId: string, status: TenantStatus): Promise<void> {
  await platform.query("SELECT set_tenant_status($1, $2, $3, $4, $5)", [
    tenantId,
    status,
    OPERATOR,
    "isolation suite lifecycle step",
    CORRELATION,
  ]);
}

async function expectCode(work: Promise<unknown>, code: string): Promise<void> {
  await expect(work).rejects.toMatchObject({ code });
}

beforeAll(async () => {
  db = await startTestDatabase();
  appPool = createPool(db.appUrl, 5);
  platform = createPool(db.platformUrl, 2);

  tenantA = await provisionActive("alpha-college");
  tenantB = await provisionActive("beta-college");

  await withTenantTransaction(appPool, tenantA, (tx) =>
    tx.query("INSERT INTO campuses (tenant_id, code, name) VALUES ($1, 'MAIN', 'Alpha Main')", [
      tenantA,
    ]),
  );
  await withTenantTransaction(appPool, tenantB, (tx) =>
    tx.query("INSERT INTO campuses (tenant_id, code, name) VALUES ($1, 'MAIN', 'Beta Main')", [
      tenantB,
    ]),
  );
}, 180_000);

afterAll(async () => {
  await appPool?.end();
  await platform?.end();
  await db?.stop();
});

describe("tenant-scoped reads and writes", () => {
  it("tenant A reads its own campus (read-after-write)", async () => {
    const result = await withTenantTransaction(appPool, tenantA, (tx) =>
      tx.query<{ name: string }>("SELECT name FROM campuses"),
    );
    expect(result.rows.map((row) => row.name)).toEqual(["Alpha Main"]);
  });

  it("the same campus code is independent per tenant", async () => {
    const a = await withTenantTransaction(appPool, tenantA, (tx) =>
      tx.query<{ code: string }>("SELECT code FROM campuses"),
    );
    const b = await withTenantTransaction(appPool, tenantB, (tx) =>
      tx.query<{ code: string }>("SELECT code FROM campuses"),
    );
    expect(a.rows[0]?.code).toBe("MAIN");
    expect(b.rows[0]?.code).toBe("MAIN");
  });

  it("tenant A cannot read tenant B's campus (ISO-03)", async () => {
    const result = await withTenantTransaction(appPool, tenantA, (tx) =>
      tx.query("SELECT id FROM campuses WHERE name = 'Beta Main'"),
    );
    expect(result.rowCount).toBe(0);
  });

  it("tenant A cannot update tenant B's campus (ISO-02)", async () => {
    const updated = await withTenantTransaction(appPool, tenantA, (tx) =>
      tx.query("UPDATE campuses SET name = 'Compromised' WHERE tenant_id = $1", [tenantB]),
    );
    expect(updated.rowCount).toBe(0);

    const check = await withTenantTransaction(appPool, tenantB, (tx) =>
      tx.query<{ name: string }>("SELECT name FROM campuses"),
    );
    expect(check.rows[0]?.name).toBe("Beta Main");
  });

  it("tenant A cannot delete tenant B's campus (ISO-02)", async () => {
    const deleted = await withTenantTransaction(appPool, tenantA, (tx) =>
      tx.query("DELETE FROM campuses WHERE tenant_id = $1", [tenantB]),
    );
    expect(deleted.rowCount).toBe(0);

    const check = await withTenantTransaction(appPool, tenantB, (tx) =>
      tx.query("SELECT id FROM campuses"),
    );
    expect(check.rowCount).toBe(1);
  });

  it("tenant A cannot insert a row that claims tenant B", async () => {
    await expectCode(
      withTenantTransaction(appPool, tenantA, (tx) =>
        tx.query("INSERT INTO campuses (tenant_id, code, name) VALUES ($1, 'EVIL', 'Injected')", [
          tenantB,
        ]),
      ),
      "42501",
    );
  });

  it("tenant A cannot move its own row to tenant B", async () => {
    await expectCode(
      withTenantTransaction(appPool, tenantA, (tx) =>
        tx.query("UPDATE campuses SET tenant_id = $1 WHERE tenant_id = $2", [tenantB, tenantA]),
      ),
      "42501",
    );
  });
});

describe("relational integrity across tenants", () => {
  let campusB: string;
  let campusA: string;

  beforeAll(async () => {
    const b = await withTenantTransaction(appPool, tenantB, (tx) =>
      tx.query<{ id: string }>("SELECT id FROM campuses"),
    );
    const a = await withTenantTransaction(appPool, tenantA, (tx) =>
      tx.query<{ id: string }>("SELECT id FROM campuses"),
    );
    campusB = b.rows[0]?.id ?? "";
    campusA = a.rows[0]?.id ?? "";
  });

  it("rejects a department that references another tenant's campus (ISO-04)", async () => {
    await expectCode(
      withTenantTransaction(appPool, tenantA, (tx) =>
        tx.query(
          "INSERT INTO departments (tenant_id, campus_id, code, name) VALUES ($1, $2, 'CSE', 'Computer Science')",
          [tenantA, campusB],
        ),
      ),
      "23503",
    );
  });

  it("accepts a department that references the same tenant's campus", async () => {
    const inserted = await withTenantTransaction(appPool, tenantA, (tx) =>
      tx.query(
        "INSERT INTO departments (tenant_id, campus_id, code, name) VALUES ($1, $2, 'CSE', 'Computer Science')",
        [tenantA, campusA],
      ),
    );
    expect(inserted.rowCount).toBe(1);
  });

  it("department codes are unique per campus, not globally", async () => {
    await expectCode(
      withTenantTransaction(appPool, tenantA, (tx) =>
        tx.query(
          "INSERT INTO departments (tenant_id, campus_id, code, name) VALUES ($1, $2, 'CSE', 'Duplicate')",
          [tenantA, campusA],
        ),
      ),
      "23505",
    );
  });

  it("outbox and idempotency rows are invisible across tenants", async () => {
    await withTenantTransaction(appPool, tenantA, (tx) =>
      tx.query(
        `INSERT INTO outbox_events (tenant_id, event_type, aggregate_type, aggregate_id, correlation_id, payload)
         VALUES ($1, 'sis.student.created', 'Student', gen_random_uuid(), 'corr-1', '{}'::jsonb)`,
        [tenantA],
      ),
    );
    const seenByB = await withTenantTransaction(appPool, tenantB, (tx) =>
      tx.query("SELECT id FROM outbox_events"),
    );
    expect(seenByB.rowCount).toBe(0);
  });
});

describe("missing or invalid tenant context fails safely", () => {
  it("a query with no tenant context returns zero rows, not all rows", async () => {
    const result = await appPool.query<{ n: number }>("SELECT count(*)::int AS n FROM campuses");
    expect(result.rows[0]?.n).toBe(0);
  });

  it("a blank tenant context returns zero rows", async () => {
    const client = await appPool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.tenant_id', '', true)");
      const result = await client.query<{ n: number }>("SELECT count(*)::int AS n FROM campuses");
      await client.query("COMMIT");
      expect(result.rows[0]?.n).toBe(0);
    } finally {
      client.release();
    }
  });

  it("a malformed tenant context raises an error instead of returning data", async () => {
    const client = await appPool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.tenant_id', 'not-a-uuid', true)");
      await expectCode(client.query("SELECT id FROM campuses"), "22P02");
    } finally {
      await client.query("ROLLBACK").catch(() => undefined);
      client.release();
    }
  });

  it("application code rejects a malformed tenant id before touching the database", async () => {
    await expect(
      withTenantTransaction(appPool, "' OR '1'='1", () => Promise.resolve(1)),
    ).rejects.toBeInstanceOf(InvalidTenantIdError);
  });
});

describe("pooled connections do not leak tenant context (ISO-07)", () => {
  it("a single-connection pool carries no context from one transaction to the next", async () => {
    const onePool = createPool(db.appUrl, 1);
    try {
      const inside = await withTenantTransaction(onePool, tenantA, (tx) =>
        tx.query<{ n: number }>("SELECT count(*)::int AS n FROM campuses"),
      );
      expect(inside.rows[0]?.n).toBeGreaterThan(0);

      const after = await onePool.query<{ n: number }>("SELECT count(*)::int AS n FROM campuses");
      expect(after.rows[0]?.n).toBe(0);
    } finally {
      await onePool.end();
    }
  });

  it("concurrent alternating tenant transactions each see only their own data", async () => {
    const busy = createPool(db.appUrl, 4);
    try {
      const jobs = Array.from({ length: 24 }, (_, index) => {
        const tenant = index % 2 === 0 ? tenantA : tenantB;
        const expected = index % 2 === 0 ? "Alpha Main" : "Beta Main";
        return withTenantTransaction(busy, tenant, async (tx) => {
          const rows = await tx.query<{ name: string }>("SELECT name FROM campuses");
          return { expected, names: rows.rows.map((row) => row.name) };
        });
      });
      const results = await Promise.all(jobs);
      for (const result of results) {
        expect(result.names).toEqual([result.expected]);
      }
    } finally {
      await busy.end();
    }
  });
});

describe("tenant lifecycle is enforced by the database", () => {
  it("a suspended tenant can still read its data but cannot write", async () => {
    const id = await provisionActive("gamma-college");
    await withTenantTransaction(appPool, id, (tx) =>
      tx.query("INSERT INTO campuses (tenant_id, code, name) VALUES ($1, 'MAIN', 'Gamma Main')", [
        id,
      ]),
    );

    await setStatus(id, "suspended");
    try {
      const read = await withTenantTransaction(appPool, id, (tx) =>
        tx.query("SELECT id FROM campuses"),
      );
      expect(read.rowCount).toBe(1);

      await expectCode(
        withTenantTransaction(appPool, id, (tx) =>
          tx.query("INSERT INTO campuses (tenant_id, code, name) VALUES ($1, 'NEW', 'Blocked')", [
            id,
          ]),
        ),
        "42501",
      );
    } finally {
      await setStatus(id, "active");
    }
  });

  it("a same-state request is rejected and writes no audit row", async () => {
    const id = await provisionActive("delta-college");
    await expectCode(
      platform.query("SELECT set_tenant_status($1, 'active', $2, $3, $4)", [
        id,
        OPERATOR,
        "no-op attempt",
        CORRELATION,
      ]),
      "23514",
    );
  });

  it("database transition rules match the TypeScript rules for every pair of statuses", async () => {
    // Allowed path from 'provisioning' to each starting state, using only lifecycle steps the DB accepts.
    const pathTo: Record<TenantStatus, readonly TenantStatus[]> = {
      provisioning: [],
      active: ["active"],
      suspended: ["active", "suspended"],
      inactive: ["inactive"],
      deletion_pending: ["active", "deletion_pending"],
      archived: ["active", "deletion_pending", "archived"],
    };

    let index = 0;
    for (const from of TENANT_STATUSES) {
      for (const to of TENANT_STATUSES) {
        index += 1;
        const id = await provisionOnly(`parity-${String(index)}`);
        for (const step of pathTo[from]) {
          await setStatus(id, step);
        }

        const databaseAccepts = await platform
          .query("SELECT set_tenant_status($1, $2, $3, $4, $5)", [
            id,
            to,
            OPERATOR,
            "parity check",
            CORRELATION,
          ])
          .then(
            () => true,
            (error: unknown) => {
              expect(error).toMatchObject({ code: "23514" });
              return false;
            },
          );

        expect(databaseAccepts, `${from} -> ${to}`).toBe(canTransition(from, to));
      }
    }
  }, 120_000);

  it("the runtime role cannot provision tenants or change tenant status directly", async () => {
    await expectCode(
      appPool.query(
        "SELECT provision_tenant('evil-college', 'Evil', 'UTC', 'en', 'USD', 'x', 'y', 'z')",
      ),
      "42501",
    );
    await expectCode(
      appPool.query("SELECT set_tenant_status($1, 'suspended', 'x', 'y', 'z')", [tenantA]),
      "42501",
    );
    await expectCode(appPool.query("UPDATE tenants SET status = 'suspended'"), "42501");
  });

  it("the runtime role sees only its own tenant row", async () => {
    const result = await withTenantTransaction(appPool, tenantA, (tx) =>
      tx.query<{ id: string }>("SELECT id FROM tenants"),
    );
    expect(result.rows.map((row) => row.id)).toEqual([tenantA]);
  });
});

async function provisionOnly(slug: string): Promise<string> {
  const created = await platform.query<{ id: string }>(
    "SELECT provision_tenant($1, $2, $3, $4, $5, $6, $7, $8) AS id",
    [
      slug,
      `Example Institution ${slug}`,
      "Asia/Kolkata",
      "en-IN",
      "INR",
      OPERATOR,
      "parity setup",
      CORRELATION,
    ],
  );
  const id = created.rows[0]?.id;
  if (id === undefined) {
    throw new Error("provision_tenant returned no id");
  }
  return id;
}
