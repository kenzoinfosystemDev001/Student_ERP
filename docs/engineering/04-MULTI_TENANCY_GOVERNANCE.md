# 04 — Multi-Tenancy Governance

**Date:** 2026-12-23 · **Status:** Tenancy default (ADR-003, pending approval G-03) implemented in Prompt 02 as option A; approval still open · **Derived from:** DATABASE-DESIGN §1, §5; SCHEMA-IMPLEMENTATION-NOTES (RLS); SECURITY §3–4; TESTING §2; FEATURE-CATALOGUE "Tenant administration".

Multi-tenancy is a foundation requirement. A leak between institutions is a **critical** incident (PERFORMANCE §9, RELEASE-CHECKLIST rollback triggers). This document sets the rules that prompts 02–11 must follow.

---

## 1. Tenancy model evaluation

| Option                                                                                                          | Isolation                               | Cost per tenant              | Operational cost                                           | Fit for this product                                 | Verdict                                                  |
| --------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ---------------------------- | ---------------------------------------------------------- | ---------------------------------------------------- | -------------------------------------------------------- |
| A. Shared database, shared schema, `tenant_id` on every tenant-owned row, composite FKs, RLS, app authorisation | Logical; strong when layers are tested  | Near zero                    | One migration path; noisy-neighbour risk handled by quotas | Matches the blueprint's table design and ADR-003     | **Recommended default**                                  |
| B. Shared database, one schema per tenant                                                                       | Stronger separation of names and grants | Medium: N schemas to migrate | Migrations ×N; long-running migrations for big tenants     | Adds schema-drift risk across hundreds of tenants    | Not recommended                                          |
| C. Database per tenant                                                                                          | Strongest logical separation            | High                         | Connection and backup management ×N                        | Suitable only for dedicated enterprise deployments   | **Enterprise option** (PRD §1, ADR-003), not built in P0 |
| D. Hybrid: A by default, C for contracted enterprise tenants                                                    | As C for those tenants                  | Mixed                        | Two deployment paths                                       | Long-term option, matches PRD "dedicated deployment" | Design the boundary now; build later                     |

**Decision requested (G-03):** accept A as the default and D as the future path. Until approved, code must work with A only and must not hard-code a single database name or connection string per tenant. Recommend passing a tenant-aware connection resolver interface from prompt 02 so that D can be added without rewriting modules.

## 2. Tenant identification

Tenant context is **derived on the server** and never taken from a client-supplied `tenantId`. Sources, in order:

1. **Host name** (`{slug}.college.example` or a verified custom domain from `tenant_domains`). Used before login to choose branding and the login route only.
2. **Authenticated session**, which maps the user to one or more memberships. A session is bound to one active tenant at a time.
3. **Explicit tenant switch** (users with several memberships): the server verifies a membership exists and that the tenant is active, then re-issues the session tenant binding. The browser may request a switch; the server decides.

Rejected sources: request body fields named `tenantId`, query parameters, custom headers, and client-side storage. API-CONTRACTS §2 says the same.

Host resolution is an unauthenticated lookup. It returns only public tenant data (name, branding, status) and must not reveal whether a slug exists beyond what the login page already shows. Rate-limit it (SECURITY §2).

## 3. Tenant lifecycle

```mermaid
stateDiagram-v2
  [*] --> Provisioning
  Provisioning --> Active: setup complete and admin invited
  Provisioning --> Failed: setup error
  Failed --> Provisioning: retry with same request id
  Active --> Suspended: operator or contract action
  Suspended --> Active: reactivation with audit
  Suspended --> Archived: contract ended and retention started
  Active --> Archived: contract ended and retention started
  Archived --> Purged: retention elapsed and no legal hold
  Archived --> Active: restored within grace period
  Purged --> [*]
```

Rules:

- **Provisioning** is idempotent per request id. A retry must not create a second tenant.
- **Suspended**: no normal user operations; authentication is refused with a stable tenant-suspended code; data is retained; the operator and a named institution contact are notified; every suspension and reactivation is audited with reason.
- **Archived**: read-only for an export window; no new writes; background jobs for the tenant are cancelled or drained.
- **Purged**: only after retention periods, legal holds and the institution's export confirmation. Academic and financial records are not purged merely because user accounts were deactivated (DATABASE §8).
- **Deletion mechanism** (per-tenant crypto-shredding or row deletion) is **not decided**. It needs legal review (G-06) before prompt 11.

## 4. Tenant configuration

- Stored in tenant-owned tables with `tenant_id`; the institution profile covers timezone, locale, currency, branding and academic settings (FEATURE "Institution profile").
- Calendars, grading schemes, fee structures and attendance policies are **versioned and effective-dated**. Historical calculations keep the version they used (PRD §9; ARCH module invariants).
- Branding assets are tenant-owned files in private storage (see §10). Only sanitised values (colours, names) are rendered; no custom HTML or scripts (SECURITY §7).
- Feature flags and entitlements are tenant-scoped. Entitlements come from the subscription plan (`subscription_plans.entitlements_json`); feature flags for staged rollout are a separate concern. **Gap:** no table for tenant feature flags exists yet (traceability G-04).

## 5. Tenant-specific roles and permissions

- Roles with `tenant_id` are tenant-owned. Platform roles have `tenant_id = NULL` (DATABASE §3 `roles`).
- **Risk:** a NULL `tenant_id` does not match a standard tenant RLS predicate. Platform roles must be handled by a separate, explicit policy or a separate table, not by loosening the tenant policy. Decide in prompt 03.
- Permission grants are scoped: tenant → campus → department → programme (PRD §9). These scopes need an explicit table (`membership_scopes`, proposed). **Gap:** not in DATABASE-DESIGN.
- A user may have several memberships with different roles in different tenants. Authorisation always uses the membership of the active tenant.

## 6. Tenant-specific academic calendars and features

- Academic years, terms and sections are tenant-owned and validated per tenant (`ends_on >= starts_on`).
- Holidays and recurrence rules are tenant data, not code (CORE §6).
- Tenant feature access (e.g. enabling the hostel module) is a flag plus entitlement. Modules check both. A disabled module returns `404` or `403` consistently and writes no data.

## 7. Tenant-specific integrations

- Provider credentials are stored in Secrets Manager under a tenant-scoped path (e.g. `tenant/{tenantId}/payments/...`). They are never in the database in plain text and never in logs.
- A webhook must map to exactly one tenant through the provider account id. A signature valid for account X must never post to tenant Y (SECURITY, webhook spoofing).
- Education-ecosystem integrations (ABC/APAAR/NAD) are per tenant and require institution authorisation before any call (SECURITY §9).

## 8. Isolation layers (defence in depth)

| Layer             | Mechanism                                                  | What it prevents                        | Limit                                            |
| ----------------- | ---------------------------------------------------------- | --------------------------------------- | ------------------------------------------------ |
| 1. Authentication | Session bound to membership                                | Anonymous access                        | Does not prevent authorised-user misuse          |
| 2. Authorisation  | Resource lookup filtered by tenant and scope; default deny | IDOR, cross-tenant reads                | Depends on every endpoint doing it               |
| 3. Repository     | Every tenant-owned query includes `tenant_id`              | Accidental unscoped queries             | Developer discipline; enforced by lint and tests |
| 4. Composite FKs  | `(tenant_id, parent_id)` references                        | Child linked to another tenant's parent | Only covers declared relations                   |
| 5. RLS            | Policy on `current_setting('app.tenant_id')` with FORCE    | Missed filters in queries               | Bypassed by superuser or BYPASSRLS roles; see §9 |
| 6. Tests          | Isolation suite (§13)                                      | Regressions                             | Only as good as coverage                         |

No layer is sufficient alone. RLS is not a replacement for application authorisation (SECURITY §4: "defence in depth").

## 9. RLS assessment (PostgreSQL)

**Verdict: adopt RLS as defence in depth, not as the sole control.**

Evidence from the blueprint: SCHEMA-IMPLEMENTATION-NOTES sets `FORCE ROW LEVEL SECURITY` and a policy using `current_setting('app.tenant_id', true)::uuid`. This has not been executed; it is a sketch.

Findings:

1. **Blank setting raises an error.** If the setting exists but is `''`, the cast `''::uuid` fails. This fails closed (no rows, an error), but the error must be mapped to a safe 500 or 403 and not leaked. **Recommendation:** use `NULLIF(current_setting('app.tenant_id', true), '')::uuid` so that an unset or blank context evaluates to NULL and matches no row.
2. **Pooled connections.** A session-level `SET` leaks the tenant to the next request that reuses the connection. **Required:** set context only with `set_config('app.tenant_id', $1, true)` (or `SET LOCAL`) inside every transaction, and make the tenant-scoped client the only way to get a connection. Prisma's middleware alone is not acceptable (DATABASE §7).
3. **Bypass roles.** Superusers and roles with `BYPASSRLS` ignore policies even with FORCE. **Required:** the runtime application role is neither superuser nor `BYPASSRLS` nor the table owner. Migrations run under a separate owner role (SCHEMA notes).
4. **Pre-login lookups.** Mapping a subject to memberships, and host to tenant, happens before tenant context. **Recommendation:** two `SECURITY DEFINER` functions with fixed search paths returning minimal columns, reviewed and tested; or a dedicated identity role with narrow grants. Do not disable RLS for these lookups.
5. **Platform operators.** Cross-tenant platform reads must not use a bypass role in the request path. Use a separate break-glass role used only by audited jobs, with time-limited credentials.
6. **Scope is not RLS.** Campus, department and programme restrictions are not tenant boundaries and RLS cannot express them cheaply. They are enforced in application authorisation and tested in the same suite.
7. **Index support.** Policies add a predicate to every query. Each tenant-owned table needs an index whose leading column is `tenant_id` (DATABASE §6).
8. **Prisma compatibility.** Prisma's query engine has no native RLS support. Tenant context must be set in the same interactive transaction as the query. **Status after Prompt 02:** the database layer sets context inside every transaction (`withTenantTransaction`) and is tested without Prisma. Prisma is not chosen; the pooler check (PgBouncer transaction mode) is not yet verified and stays open.
9. **Null tenant rows.** `roles`, `subscription_plans` and `audit_events` with a platform actor may have NULL or platform ids. Each needs an explicit policy. Do not add `OR tenant_id IS NULL` to the tenant policy; it would expose global rows to every tenant.

## 10. Caching, files, jobs, reporting

**Cache.** Every key includes the tenant id, for example `tenant:{tenantId}:campus:{campusId}:dashboard:{version}` (PERFORMANCE §5). Sensitive records are not cached unless the key includes tenant and user scope. Invalidation is triggered by the owning module's write.

**Files.** Object keys are opaque and tenant-prefixed (`tenant/{tenantId}/documents/{uuid}`). The API checks authorisation before issuing a short-lived signed URL. A signed URL for tenant A's object must not be issued to tenant B's session even if the key is known (TESTING §2, "download B's document").

**Background jobs.** The job payload includes `tenantId` and the aggregate id. The worker re-resolves the tenant, verifies the aggregate belongs to it, and sets the tenant context in its transaction before any read or write. A job without a valid tenant is rejected and dead-lettered (PERFORMANCE §6).

**Event envelopes.** Include `tenantId` (SYSTEM-ARCHITECTURE §7). Consumers must not trust it without verifying the aggregate.

**Reports and exports.** Generated under the requesting user's scope. The output object carries tenant prefix and expiry. Download links expire and are audited (CORE §11). An export created by one user is not downloadable by another user in the same tenant unless permitted.

**Analytics.** Read models are partitioned by tenant (`tenant_id` leading key). Natural-language analytics (AI) queries only approved aggregates, and only for the requesting tenant (CORE §12).

**Search and autocomplete.** Search indexes are tenant-scoped. Autocomplete must not return counts or names from other tenants (TESTING §2).

## 11. Tenant suspension and data export

- Suspension blocks authentication for that tenant's users and cancels new job submissions; it does not delete data.
- **Data export and portability** must be possible for the institution on request: a documented, tenant-scoped export of its records in a machine-readable format. The export format is **not defined** in the blueprint and needs approval.
- Backup and restore must be possible per tenant. A full-database restore restores all tenants; a per-tenant restore is **not defined** and needs an approved design. This is a risk for prompt 11.

## 12. Cross-tenant administration

- Platform operators are not tenant members. They act through a separate platform console.
- Access to a tenant's data requires a **support grant**: requester, approver, tenant, scope, reason, start and expiry time. Default expiry is short; the grant is revocable (FEATURE "Platform support access").
- Every cross-tenant action writes an audit event with the grant id and actor (SECURITY §6).
- No standing cross-tenant read access exists for engineers in production (`08-DEVELOPMENT_AND_DEPLOYMENT_GOVERNANCE.md`).
- **Gap:** the support-grant table and the platform console are not in DATABASE-DESIGN (traceability G-04).

## 13. Isolation test strategy

Every test in this suite runs in CI against a real PostgreSQL instance, with two tenants (A and B) provisioned independently (PRD §12). Each test asserts zero data leakage and records evidence.

| ID     | Layer     | Test                                                                               | Pass condition                                           |
| ------ | --------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------- |
| ISO-01 | API       | Tenant A user requests B's student, invoice, result, document and export by id     | `404` (concealed) or `403`; no B data in body or headers |
| ISO-02 | API       | Tenant A user updates or deletes B's student                                       | Rejected; B record unchanged; no audit event under A     |
| ISO-03 | DB        | App role with context A selects B rows from every tenant-owned table               | Zero rows                                                |
| ISO-04 | DB        | Insert child in tenant A referencing parent in tenant B                            | Foreign key violation                                    |
| ISO-05 | DB        | Query with no tenant context, and with blank context                               | Zero rows or a controlled error; never all rows          |
| ISO-06 | DB        | Application role is not superuser, not `BYPASSRLS`, not table owner                | Catalogue query shows the expected flags                 |
| ISO-07 | DB        | Concurrent transactions alternating contexts A and B on one pooled connection pool | No transaction sees the other tenant's rows              |
| ISO-08 | Cache     | Cache write for A, read as B with same logical key                                 | Miss; B never receives A's value                         |
| ISO-09 | Storage   | Signed-URL request for B's document with A's session                               | Refused before URL generation                            |
| ISO-10 | Jobs      | Enqueue job for tenant A with B's aggregate id                                     | Worker rejects; dead-letter; no B write                  |
| ISO-11 | Search    | A searches for a name that exists only in B                                        | No result; no count difference                           |
| ISO-12 | Reporting | A requests report or export id created by B                                        | `404`                                                    |
| ISO-13 | Webhook   | Valid signature from provider account of B delivered to A's route                  | Rejected; no payment created                             |
| ISO-14 | Admin     | Support grant expired, or wrong tenant                                             | Access refused; attempt audited                          |

Test data is synthetic. No production data is used in tests (ENGINEERING-STANDARDS §9).

## 14. Open decisions (all require approval)

| ID   | Decision                                                | Owner                            |
| ---- | ------------------------------------------------------- | -------------------------------- |
| T-01 | Accept shared-schema default and enterprise path (G-03) | Product owner and technical lead |
| T-02 | Per-tenant restore and export format                    | Product owner, operations        |
| T-03 | Tenant deletion mechanism and retention periods         | Legal, institutions              |
| T-04 | Support-grant approval workflow and maximum duration    | Security, product owner          |
| T-05 | Whether custom domains are P0                           | Product owner                    |
