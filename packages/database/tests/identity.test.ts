import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, withTenantTransaction } from "../src/index.js";
import { startTestDatabase, type TestDatabase } from "./harness.js";

/**
 * Identity and authorization data model: memberships, users, roles, permissions, scoped
 * assignments and the institution audit trail. Runs against real PostgreSQL as erp_app.
 */

const OPERATOR = "identity-test";
const CORRELATION = "identity-tests";

let db: TestDatabase;
let platform: pg.Pool;
let appPool: pg.Pool;
let alpha: string;
let beta: string;
let alphaCampus: string;
let betaCampus: string;
let alphaDept: string;
let betaDept: string;

async function provisionActive(slug: string): Promise<string> {
  const created = await platform.query<{ id: string }>(
    "SELECT provision_tenant($1,$2,$3,$4,$5,$6,$7,$8) AS id",
    [
      slug,
      `Identity ${slug}`,
      "Asia/Kolkata",
      "en-IN",
      "INR",
      OPERATOR,
      "identity test",
      CORRELATION,
    ],
  );
  const id = created.rows[0]?.id;
  if (id === undefined) throw new Error("provision_tenant returned no id");
  await platform.query("SELECT set_tenant_status($1,'active',$2,$3,$4)", [
    id,
    OPERATOR,
    "identity test",
    CORRELATION,
  ]);
  return id;
}

function inTenant<T>(tenantId: string, work: (tx: pg.PoolClient) => Promise<T>): Promise<T> {
  return withTenantTransaction(appPool, tenantId, work);
}

async function createUser(tenantId: string, email: string): Promise<string> {
  const id = randomUUID();
  await inTenant(tenantId, async (tx) => {
    await tx.query(
      "INSERT INTO users (id, email, display_name, status) VALUES ($1,$2,$3,'active')",
      [id, email, email],
    );
    await tx.query(
      "INSERT INTO institution_memberships (tenant_id, user_id, status) VALUES ($1,$2,'active')",
      [tenantId, id],
    );
  });
  return id;
}

beforeAll(async () => {
  db = await startTestDatabase();
  platform = createPool(db.platformUrl, 1);
  appPool = createPool(db.appUrl, 4);
  alpha = await provisionActive("ident-alpha");
  beta = await provisionActive("ident-beta");

  alphaCampus =
    (
      await inTenant(alpha, (tx) =>
        tx.query<{ id: string }>(
          "INSERT INTO campuses (tenant_id, code, name) VALUES ($1,'A-MAIN','Alpha main') RETURNING id",
          [alpha],
        ),
      )
    ).rows[0]?.id ?? "";
  betaCampus =
    (
      await inTenant(beta, (tx) =>
        tx.query<{ id: string }>(
          "INSERT INTO campuses (tenant_id, code, name) VALUES ($1,'B-MAIN','Beta main') RETURNING id",
          [beta],
        ),
      )
    ).rows[0]?.id ?? "";
  alphaDept =
    (
      await inTenant(alpha, (tx) =>
        tx.query<{ id: string }>(
          "INSERT INTO departments (tenant_id, campus_id, code, name) VALUES ($1,$2,'CSE','Alpha CSE') RETURNING id",
          [alpha, alphaCampus],
        ),
      )
    ).rows[0]?.id ?? "";
  betaDept =
    (
      await inTenant(beta, (tx) =>
        tx.query<{ id: string }>(
          "INSERT INTO departments (tenant_id, campus_id, code, name) VALUES ($1,$2,'CSE','Beta CSE') RETURNING id",
          [beta, betaCampus],
        ),
      )
    ).rows[0]?.id ?? "";
}, 180_000);

afterAll(async () => {
  await appPool?.end();
  await platform?.end();
  await db?.stop();
});

describe("users and memberships are tenant-scoped", () => {
  let alphaUser: string;
  let betaUser: string;

  beforeAll(async () => {
    alphaUser = await createUser(alpha, "alpha.user@example.test");
    betaUser = await createUser(beta, "beta.user@example.test");
  });

  it("a tenant sees only users that have a membership in that tenant", async () => {
    const rows = await inTenant(
      alpha,
      async (tx) => (await tx.query<{ id: string }>("SELECT id FROM users")).rows,
    );
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(alphaUser);
    expect(ids).not.toContain(betaUser);
  });

  it("a tenant cannot update a user that belongs only to another tenant", async () => {
    const result = await inTenant(alpha, (tx) =>
      tx.query("UPDATE users SET display_name = 'hijacked' WHERE id = $1", [betaUser]),
    );
    expect(result.rowCount).toBe(0);
  });

  it("a tenant cannot create a membership in another tenant", async () => {
    await expect(
      inTenant(alpha, (tx) =>
        tx.query(
          "INSERT INTO institution_memberships (tenant_id, user_id, status) VALUES ($1,$2,'active')",
          [beta, alphaUser],
        ),
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("a tenant sees only its own memberships", async () => {
    const rows = await inTenant(
      alpha,
      async (tx) =>
        (await tx.query<{ tenant_id: string }>("SELECT tenant_id FROM institution_memberships"))
          .rows,
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.tenant_id === alpha)).toBe(true);
  });

  it("the runtime role cannot read the password hash", async () => {
    // 42501 is "permission denied": the column exists, but the runtime role holds no grant on it.
    await expect(
      inTenant(alpha, (tx) => tx.query("SELECT password_hash FROM users")),
    ).rejects.toMatchObject({ code: "42501" });
  });
});

describe("roles and permissions", () => {
  it("a tenant can create and read its own custom role", async () => {
    const roleId = randomUUID();
    await inTenant(alpha, (tx) =>
      tx.query(
        "INSERT INTO roles (id, tenant_id, code, name) VALUES ($1,$2,'registrar','Registrar')",
        [roleId, alpha],
      ),
    );
    const rows = await inTenant(
      alpha,
      async (tx) =>
        (
          await tx.query<{ code: string; is_system: boolean }>(
            "SELECT code, is_system FROM roles WHERE id = $1",
            [roleId],
          )
        ).rows,
    );
    expect(rows).toEqual([{ code: "registrar", is_system: false }]);
  });

  it("a tenant cannot create a role in another tenant", async () => {
    await expect(
      inTenant(alpha, (tx) =>
        tx.query("INSERT INTO roles (tenant_id, code, name) VALUES ($1,'sneaky','Sneaky')", [beta]),
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("the runtime role cannot mark a role as a system role", async () => {
    await expect(
      inTenant(alpha, (tx) =>
        tx.query(
          "INSERT INTO roles (tenant_id, code, name, is_system) VALUES ($1,'fake_admin','Fake',true)",
          [alpha],
        ),
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("the runtime role cannot rename a role code", async () => {
    await expect(
      inTenant(alpha, (tx) =>
        tx.query("UPDATE roles SET code = 'renamed' WHERE code = 'registrar'"),
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("a permission code must match the registry format", async () => {
    const roleId = await inTenant(
      alpha,
      async (tx) =>
        (await tx.query<{ id: string }>("SELECT id FROM roles WHERE code = 'registrar'")).rows[0]
          ?.id ?? "",
    );
    await expect(
      inTenant(alpha, (tx) =>
        tx.query(
          "INSERT INTO role_permissions (tenant_id, role_id, permission_code) VALUES ($1,$2,'Bad Code')",
          [alpha, roleId],
        ),
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("a role from one tenant cannot be granted permissions by another tenant", async () => {
    const alphaRole = await inTenant(
      alpha,
      async (tx) =>
        (await tx.query<{ id: string }>("SELECT id FROM roles WHERE code = 'registrar'")).rows[0]
          ?.id ?? "",
    );
    await expect(
      inTenant(beta, (tx) =>
        tx.query(
          "INSERT INTO role_permissions (tenant_id, role_id, permission_code) VALUES ($1,$2,'students.read')",
          [beta, alphaRole],
        ),
      ),
    ).rejects.toMatchObject({ code: "23503" });
  });
});

describe("system roles are created by the platform only", () => {
  it("the platform provisions a system role with its permissions", async () => {
    await platform.query(
      "SELECT provision_system_role($1,'institution_admin','Institution admin',$2)",
      [alpha, ["students.read", "users.manage"]],
    );
    const rows = await inTenant(
      alpha,
      async (tx) =>
        (
          await tx.query<{ is_system: boolean }>(
            "SELECT is_system FROM roles WHERE code = 'institution_admin'",
          )
        ).rows,
    );
    expect(rows).toEqual([{ is_system: true }]);
  });

  it("the runtime role cannot call the system-role function", async () => {
    await expect(
      inTenant(alpha, (tx) =>
        tx.query("SELECT provision_system_role($1,'x_role','X',ARRAY['students.read'])", [alpha]),
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("a system role cannot be renamed, deactivated or deleted by the application", async () => {
    await expect(
      inTenant(alpha, (tx) =>
        tx.query("UPDATE roles SET name = 'Hacked' WHERE code = 'institution_admin'"),
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      inTenant(alpha, (tx) => tx.query("DELETE FROM roles WHERE code = 'institution_admin'")),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("a system role cannot replace a custom role with the same code", async () => {
    await expect(
      platform.query(
        "SELECT provision_system_role($1,'registrar','Registrar',ARRAY['students.read'])",
        [alpha],
      ),
    ).rejects.toMatchObject({ code: "23505" });
  });

  it("a system role cannot be created for a tenant that does not exist", async () => {
    await expect(
      platform.query(
        "SELECT provision_system_role($1,'ghost_role','Ghost',ARRAY['students.read'])",
        [randomUUID()],
      ),
    ).rejects.toMatchObject({ code: "23503" });
  });
});

describe("scoped role assignments", () => {
  let membershipAlpha: string;
  let membershipBeta: string;
  let registrarRole: string;

  beforeAll(async () => {
    const userA = await createUser(alpha, "scope.alpha@example.test");
    const userB = await createUser(beta, "scope.beta@example.test");
    membershipAlpha = await inTenant(
      alpha,
      async (tx) =>
        (
          await tx.query<{ id: string }>(
            "SELECT id FROM institution_memberships WHERE user_id = $1",
            [userA],
          )
        ).rows[0]?.id ?? "",
    );
    membershipBeta = await inTenant(
      beta,
      async (tx) =>
        (
          await tx.query<{ id: string }>(
            "SELECT id FROM institution_memberships WHERE user_id = $1",
            [userB],
          )
        ).rows[0]?.id ?? "",
    );
    registrarRole = await inTenant(
      alpha,
      async (tx) =>
        (await tx.query<{ id: string }>("SELECT id FROM roles WHERE code = 'registrar'")).rows[0]
          ?.id ?? "",
    );
  });

  it("assigns a role to a membership in the same institution at campus scope", async () => {
    await inTenant(alpha, (tx) =>
      tx.query(
        "INSERT INTO role_assignments (tenant_id, membership_id, role_id, scope_type, scope_campus_id) VALUES ($1,$2,$3,'campus',$4)",
        [alpha, membershipAlpha, registrarRole, alphaCampus],
      ),
    );
    const rows = await inTenant(
      alpha,
      async (tx) =>
        (
          await tx.query<Record<string, unknown>>(
            "SELECT 1 FROM role_assignments WHERE membership_id = $1",
            [membershipAlpha],
          )
        ).rows,
    );
    expect(rows).toHaveLength(1);
  });

  it("cannot assign a role to another tenant's membership", async () => {
    await expect(
      inTenant(alpha, (tx) =>
        tx.query(
          "INSERT INTO role_assignments (tenant_id, membership_id, role_id, scope_type) VALUES ($1,$2,$3,'institution')",
          [alpha, membershipBeta, registrarRole],
        ),
      ),
    ).rejects.toMatchObject({ code: "23503" });
  });

  it("cannot scope a role to another tenant's campus", async () => {
    await expect(
      inTenant(alpha, (tx) =>
        tx.query(
          "INSERT INTO role_assignments (tenant_id, membership_id, role_id, scope_type, scope_campus_id) VALUES ($1,$2,$3,'campus',$4)",
          [alpha, membershipAlpha, registrarRole, betaCampus],
        ),
      ),
    ).rejects.toMatchObject({ code: "23503" });
  });

  it("cannot scope a role to another tenant's department", async () => {
    await expect(
      inTenant(alpha, (tx) =>
        tx.query(
          "INSERT INTO role_assignments (tenant_id, membership_id, role_id, scope_type, scope_department_id) VALUES ($1,$2,$3,'department',$4)",
          [alpha, membershipAlpha, registrarRole, betaDept],
        ),
      ),
    ).rejects.toMatchObject({ code: "23503" });
  });

  it("a campus scope must name a campus and nothing else", async () => {
    await expect(
      inTenant(alpha, (tx) =>
        tx.query(
          "INSERT INTO role_assignments (tenant_id, membership_id, role_id, scope_type) VALUES ($1,$2,$3,'campus')",
          [alpha, membershipAlpha, registrarRole],
        ),
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("a department scope with a campus attached is refused", async () => {
    await expect(
      inTenant(alpha, (tx) =>
        tx.query(
          "INSERT INTO role_assignments (tenant_id, membership_id, role_id, scope_type, scope_department_id, scope_campus_id) VALUES ($1,$2,$3,'department',$4,$5)",
          [alpha, membershipAlpha, registrarRole, alphaDept, alphaCampus],
        ),
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("the other tenant cannot see the assignment", async () => {
    const rows = await inTenant(
      beta,
      async (tx) =>
        (await tx.query<Record<string, unknown>>("SELECT 1 FROM role_assignments")).rows,
    );
    expect(rows).toHaveLength(0);
  });
});

describe("institution audit events are append-only and tenant-scoped", () => {
  it("records an event for the tenant", async () => {
    await inTenant(alpha, (tx) =>
      tx.query(
        "INSERT INTO institution_audit_events (tenant_id, action, target_type, target_id, outcome) VALUES ($1,'role.created','role','registrar','success')",
        [alpha],
      ),
    );
    const rows = await inTenant(
      alpha,
      async (tx) =>
        (
          await tx.query<Record<string, unknown>>(
            "SELECT 1 FROM institution_audit_events WHERE action = 'role.created'",
          )
        ).rows,
    );
    expect(rows.length).toBeGreaterThan(0);
  });

  it("the other tenant cannot read it", async () => {
    const rows = await inTenant(
      beta,
      async (tx) =>
        (await tx.query<Record<string, unknown>>("SELECT 1 FROM institution_audit_events")).rows,
    );
    expect(rows).toHaveLength(0);
  });

  it("events cannot be updated or deleted, even by the owning tenant", async () => {
    await expect(
      inTenant(alpha, (tx) => tx.query("UPDATE institution_audit_events SET outcome = 'denied'")),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      inTenant(alpha, (tx) => tx.query("DELETE FROM institution_audit_events")),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("an event cannot be written under another tenant's id", async () => {
    await expect(
      inTenant(alpha, (tx) =>
        tx.query(
          "INSERT INTO institution_audit_events (tenant_id, action, target_type, outcome) VALUES ($1,'role.created','role','success')",
          [beta],
        ),
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("an action name must be a lowercase identifier", async () => {
    await expect(
      inTenant(alpha, (tx) =>
        tx.query(
          "INSERT INTO institution_audit_events (tenant_id, action, target_type, outcome) VALUES ($1,'Role Created','role','success')",
          [alpha],
        ),
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });
});
