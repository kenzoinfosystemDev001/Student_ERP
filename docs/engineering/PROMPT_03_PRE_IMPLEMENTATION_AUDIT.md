# Prompt 03 — Pre-Implementation Audit (Stage 1)

Date: 2026-12-23 · Branch: `docs/engineering-governance` · Base commit: `cf7cec7` · Scope: read-only audit. No code or schema was changed for Prompt 03.

## 1. Result

**Stage 2 is blocked.** The governance set makes the identity provider a prerequisite for Prompt 03, and the requested design (in-house password login, reset, and TOTP MFA) conflicts with the documented decision not to build a custom authentication system. The decision needed from the owner is in §8.

## 2. Repository state

- Branch `docs/engineering-governance`, clean before this audit. Last commits: `cf7cec7` (API and web shell), `c8173e6` (Prompt 02 status docs), `2adf99c` (Prompt 02 foundation).
- Tracked build artifacts: none. The web app's `tsconfig.tsbuildinfo` is not tracked.
- Packages: `packages/config` (env validation), `packages/database` (migrations, RLS, lifecycle, seed). Apps: `apps/api` (NestJS, ESM, `/health`, `/ready`, `/v1/tenant`, `/v1/campuses`), `apps/web` (Next.js 16 shell with one server-rendered page).
- Tests: 65 passing (7 config, 47 database, 11 API).

## 3. Existing identity-related implementation

| Area                                         | Found               | Notes                                                                                                               |
| -------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Users table                                  | **None**            | No account, membership, role, or session tables exist.                                                              |
| Password hashing                             | **None**            | No hashing library in any `package.json`.                                                                           |
| Sessions or tokens                           | **None**            | The word "session" appears only in SQL (`app.tenant_id` set per transaction).                                       |
| Login, logout, reset, verification endpoints | **None**            | API exposes only health, readiness, tenant profile, campus list.                                                    |
| Auth middleware or guard                     | **One, partial**    | `TenantGuard` resolves the tenant from the `Host` header only. It does not authenticate anyone.                     |
| Frontend auth                                | **None**            | No login screen, no protected routes.                                                                               |
| Roles and permissions                        | **None**            |                                                                                                                     |
| Audit                                        | **Partial**         | `platform_audit_logs` (append-only, platform-only). No institution-level audit table and no request correlation ID. |
| Tenant resolution                            | **Present, tested** | `erp_private.resolve_tenant_by_hostname` (verified domains only).                                                   |
| Tenant context                               | **Present, tested** | `withTenantTransaction` sets `app.tenant_id` per transaction.                                                       |

## 4. Existing database

Tables (from the migrations): `tenants`, `tenant_domains`, `tenant_features`, `tenant_settings`, `tenant_subscriptions`, `campuses`, `departments`, `academic_years`, `idempotency_keys`, `outbox_events`, `processed_events`, `platform_audit_logs`. RLS is forced on all tenant tables. The runtime role is `erp_app` (no `BYPASSRLS`, not an owner). Privileged functions live in `erp_private`.

Gaps for Prompt 03 (from governance G-04): users, memberships, roles, role permissions, role assignments, campus and department assignments, sessions, login events, password-reset and verification tokens, invitations, MFA configuration, recovery codes, institution-level audit events, and membership scopes.

## 5. Existing API and frontend conventions

- API: NestJS, ESM, versioned under `/v1`, errors via Nest exceptions. No request validation library is wired in yet (zod exists in `packages/config`). No structured logger. No correlation IDs.
- Web: Next.js App Router, server components calling the API through `node:http` with the page's Host. No client-side state management, no design system, no protected-route pattern.
- Tests: Vitest against real PostgreSQL 17 (`embedded-postgres`). No browser or end-to-end tests configured.

## 6. Security risks found

1. **Public data without authentication.** `/v1/campuses` and `/v1/tenant` return data to any client that can reach a verified hostname. This is documented and is the first thing Prompt 03 must close.
2. **No authentication surface exists**, so there is nothing to test for login abuse, session fixation or CSRF yet.
3. **Pre-tenant path** needs a design for login (the user is not yet tied to a tenant). Governance §9.4 requires it to be narrow and tested. This is still open.
4. **Environment file:** `.env` holds local database URLs with generated passwords. It is gitignored and was not committed. Keep it that way.
5. **Earlier exposure:** a database password was pasted into chat during Prompt 01 and has not been confirmed as rotated.

## 7. Conflicts with earlier documentation

| #      | Conflict                                                                                                                                                                                                | Source                                                                            | Consequence                                                                                                                                              |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C-P3-1 | Prompt 03 requires in-house email/password, reset and TOTP. Governance says do not invent an authentication protocol and use an OIDC provider.                                                          | Prompt 03 §4; `06` §2; ADR-004 (rejected: "build a custom authentication system") | Direct conflict.                                                                                                                                         |
| C-P3-2 | Governance makes the identity provider (G-01) a prerequisite for Prompt 03 and says to stop if it is pending.                                                                                           | `11` §2 step 4; `11` §3 table row 03; `01` G-01                                   | Stage 2 must not start until decided.                                                                                                                    |
| C-P3-3 | Prompt 03 references Prompt 02 docs that were never created: `MULTI_TENANCY_IMPLEMENTATION.md`, `MONOREPO_AND_PACKAGE_ARCHITECTURE.md`, `DATABASE_SECURITY_AND_TESTING.md`, `INFRASTRUCTURE_AND_CI.md`. | Prompt 03 §3, §4                                                                  | Prompt 02 produced `DATABASE_FOUNDATION.md` and `PROMPT_02_EXECUTION_REPORT.md` instead. The missing ones should be written or the references corrected. |
| C-P3-4 | Prompt 03 refers to Prompt 01 files by bare names (for example `PROJECT_UNDERSTANDING.md`). Actual names have numeric prefixes (`01-PROJECT_UNDERSTANDING.md`).                                         | Prompt 03 §2                                                                      | Mapping: the numbered files, e.g. `06-SECURITY_GOVERNANCE.md` for `SECURITY_GOVERNANCE.md`.                                                              |
| C-P3-5 | Prompt 03 proposes Argon2id. The repo has no native hashing dependency.                                                                                                                                 | Prompt 03 §4.3                                                                    | Node's built-in `scrypt` (OWASP-accepted) needs no new native dependency. Argon2id would add a native module on Windows and in CI.                       |
| C-P3-6 | Prompt 03 asks for permanent scope-aware RBAC, support access and MFA. Governance defers support access to ADR-013 (pending) and the authorization matrix to prompt 03.                                 | `11` §4; ADR-013                                                                  | Support access needs its own approval before build.                                                                                                      |

## 8. Decision required before Stage 2

**Decision (owner, 2026-12-23): Option C.** Provider-independent identity and authorization are built now. Login credentials (Option A or B) remain blocked until an identity provider is chosen (G-01).

Choose one:

**Option A — Use an OIDC provider (governance-compliant, recommended).**

- Select a provider (G-01). Candidates to evaluate: a managed OIDC service, Microsoft Entra ID, Google Identity, or a self-hosted Keycloak. The evaluation criteria are in `01` G-01: cost, data location (India), MFA, and provisioning (SCIM).
- The application stores profiles and memberships but no passwords. Prompt 03 then implements the OIDC Authorization Code + PKCE flow, server-side sessions in `HttpOnly` cookies, memberships, RBAC, institution and platform administration, and audit.
- Password reset and MFA are provider-managed. Tests run against the provider's test tenant.

**Option B — In-house password authentication (requires an explicit override of ADR-004 and `06` §2).**

- Build password login with `scrypt`, reset tokens (hashed, single-use, expiring), TOTP MFA with recovery codes, and server-side sessions.
- This is a substantial security surface. It needs an independent security review before any real data is loaded, and the governance documents must be amended.

**Option C — Split the phase.** Build the provider-independent parts now (membership, roles and permissions registry, tenant-scoped user administration, institution and campus admin, audit, and session storage) and defer the credential flow until the provider is chosen. This is reversible and keeps most of Prompt 03 moving.

My recommendation is **Option C now, Option A as the credential path**. It avoids a custom authentication design that the governance set rejected, and it lets the authorization and administration work start.

## 9. Proposed Stage 2 scope (if Option C is approved)

- Migrations: `users` (global identity, no tenant_id), `institution_memberships` (tenant-scoped, RLS), `roles`, `permissions`, `role_permissions`, `role_assignments` (tenant-scoped), `campus_assignments`, `department_assignments`, `institution_audit_events` (tenant-scoped, append-only). Session storage is deferred to the credential path.
- Keep the identity provider's subject identifier (`external_subject`) on `users` so Option A can attach without a rewrite.
- ISO tests for every new tenant table (ISO-02, ISO-03, ISO-04, ISO-06, ISO-07), added as the tables are created.
- No frontend work until the backend contracts and tests are in place.

## 10. Open items

- Identity provider decision (G-01).
- Region and data residency (G-02), which affects the provider choice.
- Tenancy default (G-03): already implemented as shared schema with RLS, still awaiting approval.
- Support-access workflow and maximum duration (ADR-013, T-04).
- Whether the Prompt 01 database password exposed in chat has been rotated.
