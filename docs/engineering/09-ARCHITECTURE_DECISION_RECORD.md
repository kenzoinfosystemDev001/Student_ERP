# 09 — Architecture Decision Record (ADR) Register

**Register created:** 2026-12-23 · **Statuses used:** Accepted · Proposed · Pending approval · Superseded

**Status rule applied.** No document in the repository records an approval or sign-off. So **no decision is marked Accepted**. Source-blueprint decisions are marked _Pending approval_ because each one changes the product or the cost base. Engineering-only recommendations are marked _Proposed_. Anything a later prompt must decide is listed as _Pending approval_ with the prompt that needs it.

---

## Part A — Decisions taken from the source blueprint (ADR-001 to ADR-006)

### ADR-001 — Modular monolith first

- **Status:** Pending approval (source: SYSTEM-ARCHITECTURE ADR-001) · **Date:** 2026-12-23
- **Context:** Enrolment, results and finance need cross-domain transactions. Team is small (ROADMAP).
- **Options:** (a) Modular monolith. (b) Microservices from the start. (c) Service-oriented hybrid.
- **Decision (proposed):** one API deployable with strict module boundaries, plus worker processes from the same codebase.
- **Reasoning:** ACID across domains; lower operational cost; extraction remains possible.
- **Consequences:** module boundary checks in CI; discipline required to avoid shared tables; scaling is per deployable, not per domain.
- **Revisit when:** independent scaling, security boundary, team ownership or release cadence needs are measured (`03` §1).

### ADR-002 — PostgreSQL as system of record

- **Status:** Pending approval (source ADR-002) · **Date:** 2026-12-23
- **Context:** Constraints and transactions are essential for enrolment, results and finance.
- **Options:** PostgreSQL; a document store; a split of relational core with document side stores.
- **Decision (proposed):** PostgreSQL is the only system of record. JSONB only for bounded configurable metadata (not core relations).
- **Consequences:** `rules_json` for grading and entitlement JSON must be schema-validated and versioned (`05` §7).

### ADR-003 — Shared database with tenant isolation as default

- **Status:** Pending approval (source ADR-003; open item G-03) · **Date:** 2026-12-23
- **Context:** Many institutions; some enterprise customers ask for stronger isolation.
- **Options:** A shared schema with `tenant_id` and RLS; schema per tenant; database per tenant; hybrid. Full evaluation in `04` §1.
- **Decision (proposed):** shared schema with `tenant_id`, composite FKs, RLS as defence in depth, and application authorisation. Dedicated database is a deployment option, not a separate code path. The connection layer must allow it later.
- **Consequences:** every query is tenant-scoped; isolation suite required (`04` §13); RLS limits listed in `04` §9.

### ADR-004 — OIDC identity

- **Status:** Pending approval (source ADR-004; provider not selected, G-01) · **Date:** 2026-12-23
- **Context:** Login, MFA and recovery are required (PRD; FEATURE "Identity and access").
- **Options:** Use a mature OIDC provider (managed or self-hosted). Build a custom authentication system (rejected by source).
- **Decision (proposed):** use an OIDC provider. Application stores user profile and memberships. Provider chosen in prompt 03 after evaluation of cost, MFA options, data location and provisioning support.
- **Consequences:** a dependency on the provider's uptime and data location (G-02); the pre-tenant lookup path (`04` §9.4).

### ADR-005 — API-first

- **Status:** Pending approval (source ADR-005) · **Date:** 2026-12-23
- **Context:** Web and mobile must share business behaviour (PRD §6).
- **Decision (proposed):** versioned REST API with OpenAPI as the contract; webhooks for provider callbacks; internal events for async work.
- **Consequences:** OpenAPI drift check in CI; the OpenAPI file does not exist yet (`02` §8).

### ADR-006 — No premature microservices

- **Status:** Pending approval (source ADR-006) · **Date:** 2026-12-23
- **Context:** Operational cost of distributed systems.
- **Decision (proposed):** extract only with evidence from profiling, ownership, security boundary or scaling.
- **Consequences:** extraction seams must be kept clean (no cross-module table access).

---

## Part B — Decisions identified by this audit

### ADR-007 — Execution sequence for Master Prompts 02–11

- **Status:** Accepted · **Date:** 2026-12-23 · **Source:** `01` C-01, C-02, C-04
- **Approval:** the user approved the revised order in chat on 2026-12-23: `11-MASTER_PROMPT_EXECUTION_GUIDE.md` §3, with option (a) for the 06a/06b split.
- **Context:** Three sequences conflict: the brief's 11 prompts; IMPLEMENTATION-ROADMAP Phases 0–9; AI-GUIDELINES' 12 steps. Attendance is placed before timetable, but attendance sessions are created from timetable slots.
- **Options:** (a) keep the brief's order and accept a rework risk; (b) move timetable before attendance (prompt 05 academics, then 06 timetable, then attendance); (c) split attendance so manual sessions come first and timetable linkage is added later.
- **Recommendation:** option (b). It is the least rework. The brief says the approved roadmap must not be altered silently, so it is pending approval. See `11-MASTER_PROMPT_EXECUTION_GUIDE.md` §3.
- **Consequences:** a changed prompt order; attendance and timetable scope change.

### ADR-008 — Admission application fee depends on Finance

- **Status:** Accepted (follows the approved order in ADR-007; option (b), the feature gate) · **Date:** 2026-12-23 · **Source:** `01` C-03
- **Context:** Admission journey requires "fee confirmation where required"; Finance is prompt 07.
- **Options:** (a) make application fee P0 and build a minimal fee flow in prompt 04 (duplicates Finance work); (b) defer the fee step behind a feature flag until Finance (recommended); (c) remove the fee step from P0.
- **Recommendation:** option (b). No mock payment is allowed (AI-GUIDELINES "Do not use mock data in production paths").
- **Consequences:** admissions for fee-bearing programmes cannot complete the fee step in P0 until prompt 07.

### ADR-009 — Idempotency-key store

- **Status:** Proposed (engineering); table design needs approval of retention · **Date:** 2026-12-23 · **Source:** `02` R-06; API-CONTRACTS §1
- **Context:** `Idempotency-Key` is required on critical creates, but no table exists.
- **Decision (proposed):** table `idempotency_keys` with `tenant_id`, `user_id`, `endpoint`, `key`, `request_hash`, `response_snapshot` (no sensitive fields), `created_at`, `expires_at`; unique on `(tenant_id, user_id, endpoint, key)`; RLS applied. Retention 24 hours (REC-05).
- **Consequences:** an extra write on each critical request; cleanup job.

### ADR-010 — Journal balance enforcement

- **Status:** Proposed · **Date:** 2026-12-23 · **Source:** `02` R-07; CORE §8; DATABASE §4
- **Context:** `SUM(debit) = SUM(credit)` per journal and currency must hold. A row-level CHECK cannot express it.
- **Options:** (a) application service only; (b) a deferred constraint trigger that checks balance at commit; (c) both, with the trigger as final guard.
- **Decision (proposed):** option (c). Posting is only through the finance posting service. A `DEFERRABLE INITIALLY DEFERRED` constraint trigger checks balance at commit. Posted entries are immutable by role grants and trigger.
- **Consequences:** a reviewed trigger in migrations; the rule in DATABASE §3 "Triggers only when…" is satisfied because no other form enforces it.

### ADR-011 — Tenant context mechanism

- **Status:** Implemented in Prompt 02 (within the pending tenancy default ADR-003; not yet approved) · **Date:** 2026-12-23 · **Source:** `04` §9
- **Decision (proposed):** set `app.tenant_id` with `set_config(..., true)` inside each transaction; policies use `NULLIF(current_setting('app.tenant_id', true), '')::uuid`; runtime role is non-owner, non-superuser, without `BYPASSRLS`.
- **Consequences:** every repository call runs in a tenant-bound transaction; the Prisma wrapper must enforce this.

### ADR-012 — Pre-tenant lookup path

- **Status:** Implemented in Prompt 02 for host lookup; membership lookup pending prompt 03 · **Date:** 2026-12-23 · **Source:** `04` §9.4; `02` S-03
- **Decision (implemented):** narrow `SECURITY DEFINER` functions in schema `erp_private`, owned by the non-login `erp_lookup` role, with fixed `search_path`. Host lookup is tested; the membership lookup is not built.
- **Consequences:** a small, audited set of definer functions that must be reviewed on every change.

### ADR-013 — Platform support access

- **Status:** Pending approval (approval workflow) · **Date:** 2026-12-23 · **Source:** SECURITY §3; FEATURE "Platform support access"; `04` §12
- **Decision (proposed):** support grants table with approver, scope, reason, expiry; break-glass DB role used only by audited jobs; no standing access.
- **Consequences:** support process must be defined by the business.

### ADR-014 — Frontend framework

- **Status:** Proposed (documented default: Next.js; App Router choice is REC-01) · **Date:** 2026-12-23 · **Source:** TECHNOLOGY-STACK
- **Decision (proposed):** Next.js with TypeScript; App Router with server components for authenticated pages.

### ADR-015 — Cloud region and data residency

- **Status:** Pending approval · **Date:** 2026-12-23 · **Source:** README "validate data residency"; `01` G-02
- **Decision:** not made. Required before production and before any vendor contract.

### ADR-016 — Tenant deletion and per-tenant restore

- **Status:** Pending approval · **Date:** 2026-12-23 · **Source:** `04` T-02, T-03
- **Decision:** not made. Requires legal review and an approved restore design.

### ADR-017 — Data-classification and retention schedule

- **Status:** Pending approval · **Date:** 2026-12-23 · **Source:** SECURITY §5, §9; DATABASE §8; `06` SEC-D3
- **Decision:** not made.

### ADR-018 — Policy values (attendance, grading, fees, refunds)

- **Status:** Pending approval · **Date:** 2026-12-23 · **Source:** `01` G-05
- **Decision:** not made. Must come from institution-approved examples, which are not in the repository.

### ADR-019 — Dependency-boundary enforcement tool

- **Status:** Proposed (REC-06) · **Date:** 2026-12-23 · **Source:** SYSTEM-ARCHITECTURE §5 (no circular dependencies)

---

## Part C — Engineering recommendations (REC)

Not decisions; each is a default an engineer may override with a written reason in the PR.

| ID     | Recommendation                                                                                   | Reason                                             | Needs approval           |
| ------ | ------------------------------------------------------------------------------------------------ | -------------------------------------------------- | ------------------------ |
| REC-01 | Next.js App Router with server components for authenticated pages                                | Keeps data fetching server-side                    | No                       |
| REC-02 | Default page size 25; maximum 100                                                                | Source requires cursor pagination without numbers  | No                       |
| REC-03 | One runtime validation library, chosen in prompt 02 (e.g. Zod), shared via `packages/validation` | Single schema for API and web                      | No                       |
| REC-04 | Queues: `critical`, `default`, `bulk`, `scheduled`                                               | Source requires separated queues without names     | No                       |
| REC-05 | Idempotency keys retained 24 hours minimum                                                       | Source requires keys; no retention given           | No                       |
| REC-06 | Dependency-cruiser or equivalent in CI                                                           | Enforces no cycles and no deep imports             | No                       |
| REC-07 | ESLint security rules, secret scanning, dependency scanning in CI                                | Matches security testing table in `06` §13         | No                       |
| REC-08 | Recovery and performance numbers stay labelled _proposed_ until measured                         | Source says so                                     | No                       |
| REC-09 | Separation of duties: the person who requests a refund cannot approve it                         | Financial control; not stated in source            | **Yes** (finance policy) |
| REC-10 | Two approvers for admin-role grants                                                              | Privilege escalation control; not stated in source | **Yes**                  |

---

## Part D — Summary

| Status                  | Count | Items                                                                                             |
| ----------------------- | ----- | ------------------------------------------------------------------------------------------------- |
| Accepted                | 2     | ADR-007 and ADR-008, approved by the user in chat on 2026-12-23. No other approval record exists. |
| Pending approval        | 11    | ADR-001 to ADR-006, ADR-013, ADR-015 to ADR-018                                                   |
| Implemented (Prompt 02) | 2     | ADR-011, ADR-012 (both within pending ADR-003)                                                    |
| Proposed                | 4     | ADR-009, ADR-010, ADR-014, ADR-019                                                                |
| Recommendations         | 10    | REC-01 to REC-10. REC-09 and REC-10 need approval; the others are engineering defaults.           |
| Superseded              | 0     | None                                                                                              |
