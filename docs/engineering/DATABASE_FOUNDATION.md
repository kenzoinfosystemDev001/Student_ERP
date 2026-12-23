# Database Foundation (Master Prompt 02)

Status: implemented and verified locally against PostgreSQL 17.12. Scope is the tenancy foundation only. No business modules.

## 1. Stack in use

- PostgreSQL 17, reached through `pg` (node-postgres). Migrations are reviewed raw SQL, forward-only.
- The ORM is not chosen (ADR pending). Nothing here depends on Prisma or any other ORM.
- Test database: `embedded-postgres` 17.12.0-beta.19 (real PostgreSQL binaries, throwaway cluster per test file, random ports and passwords). Not mocks.

## 2. Roles (`infrastructure/database/bootstrap-roles.sql`)

| Role                 | Login | BYPASSRLS | Purpose                                                             |
| -------------------- | ----- | --------- | ------------------------------------------------------------------- |
| `erp_lookup`         | no    | yes       | Non-login owner of the SECURITY DEFINER functions in `erp_private`. |
| `erp_migrator`       | yes   | no        | Owns tables; runs migrations. Member of `erp_lookup`.               |
| `erp_app`            | yes   | no        | Runtime role. NOINHERIT, not an owner, subject to RLS.              |
| `erp_platform_admin` | yes   | no        | Platform operations, through functions only.                        |

Passwords are never in the script. Each deployment sets them. `PUBLIC` loses CREATE on `public`.

## 3. Schema (`packages/database/migrations/0001_tenancy_foundation.sql`)

Tenant-scoped tables carry `tenant_id`. Parent references are composite `(tenant_id, parent_id)` foreign keys, so a row cannot point at another tenant's parent (ISO-04). Tables: `campuses`, `departments`, `academic_years`, `tenant_settings`, `tenant_features`, `tenant_subscriptions`, `tenant_domains`, `idempotency_keys`, `outbox_events`, `processed_events`. Global: `tenants`, `platform_audit_logs`.

`tenant_domains.hostname` is globally unique, so one hostname maps to one tenant.

## 4. Row-level security (`0002_row_level_security.sql`)

- Every tenant table has `ENABLE` and `FORCE ROW LEVEL SECURITY`.
- Policies compare `tenant_id` with `erp_private.app_current_tenant_id()`, which reads `app.tenant_id` through `NULLIF(..., '')`. With no context the result is NULL, so the policy matches zero rows. This is fail-closed.
- Writes also require the tenant to be active (`erp_private.app_tenant_is_active`).
- Tenant context is transaction-local: `set_config('app.tenant_id', $1, true)` inside `withTenantTransaction`. Pooled connections therefore carry no context between transactions (ISO-07).
- Privileged logic lives in `erp_private` (owned by `erp_lookup`): host and slug resolution, provisioning, and status changes. `erp_app` can execute these but cannot read the `tenants` table directly beyond its own row.

## 5. Tenant lifecycle

Statuses: `provisioning`, `active`, `suspended`, `inactive`, `deletion_pending`, `archived`. The transition table is enforced in two places:

- the database trigger `enforce_tenant_status_transition`, and
- `packages/database/src/tenant-lifecycle.ts`.

A parity test checks all 36 status pairs against both implementations. `set_tenant_status` rejects a same-state request (SQLSTATE 23514), so the audit log never records a no-op change. A suspended tenant can read its data and cannot write (covered by a test).

`platform_audit_logs` is append-only: a trigger refuses UPDATE, DELETE, and TRUNCATE.

## 6. Migrations

`packages/database/src/migrate.ts` and `src/cli/migrate.ts`:

- applies each file in its own transaction, in filename order,
- records the sha256 checksum in `schema_migrations`,
- skips applied files on re-run,
- refuses to run if an applied file has changed on disk.

Run: `npm run migrate` with `MIGRATION_DATABASE_URL` set. The URL is never printed.

## 7. Seed

`packages/database/src/cli/seed.ts` (`npm run seed -w @erp/database`). It provisions the development tenant `dev-institute`, one campus (`MAIN`), one department (`CSE`), and one academic year (`2026-27`). It is idempotent and refuses to run when `NODE_ENV=production`. Required variables: `PLATFORM_DATABASE_URL`, `DATABASE_URL`.

## 8. Configuration (`packages/config`)

`parseEnv` validates with zod. Error messages name variables but never print values. Outside development, `DATABASE_URL` must set `sslmode=require` or `verify-full`.

## 9. Local database

`infrastructure/docker/docker-compose.yml` runs PostgreSQL 17 on `127.0.0.1:5432` with a named volume. Credentials come from `.env`. This file is validated as YAML only; Docker was not running on the build machine, so the container itself was not started.

## 10. Known limits

- The runtime role `erp_app` is not yet used by an application; no API exists yet.
- No connection-level pool sizing or statement timeouts are configured yet.
- Hostname verification (DNS/TXT proof) is not implemented; `tenant_domains.verification_status` is data only.
- Backups, PITR, and restore drills are not configured (ADR pending).

## 11. Identity and authorization tables (migration 0003)

Added in Prompt 03, Stage 2. Provider-independent: no credentials, no sessions.

| Table                      | Tenant-scoped | Notes                                                                                                                                                                                       |
| -------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`                    | No (global)   | Visible only through a membership in the current tenant (RLS). No password columns. `external_subject` is reserved for a future OIDC provider.                                              |
| `institution_memberships`  | Yes           | One user, one membership per institution.                                                                                                                                                   |
| `roles`                    | Yes           | `is_system` cannot be set or changed by the runtime role (column privileges and a trigger). System roles come from `erp_private.provision_system_role`, callable only by the platform role. |
| `role_permissions`         | Yes           | Permission codes are checked by format here; the registry check is in code.                                                                                                                 |
| `role_assignments`         | Yes           | Scope is institution, campus or department. Campus and department references are composite foreign keys, so they must belong to the same tenant.                                            |
| `institution_audit_events` | Yes           | Append-only (trigger). Read and insert only for the owning tenant.                                                                                                                          |

Tests: `packages/database/tests/identity.test.ts` (28 tests). A mutation check that weakened the user-visibility policy failed one of them.
