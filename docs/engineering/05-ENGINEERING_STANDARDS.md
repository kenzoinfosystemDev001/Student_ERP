# 05 — Engineering Standards

**Date:** 2026-12-23 · **Status:** Proposed; binding for prompts 02–11 once approved · **Derived from:** TECHNOLOGY-STACK "Standards"; SCHEMA-IMPLEMENTATION-NOTES; API-CONTRACTS; AI-CODING-AGENT-GUIDELINES; TESTING-AND-DEFINITION-OF-DONE.

These standards stop different prompts from inventing different conventions. Where a rule is a **recommendation** rather than a source requirement, it says so.

---

## 1. Precedence

1. Security and tenancy rules (`04`, `06`) override everything here.
2. Source blueprint rules (TECHNOLOGY-STACK, API-CONTRACTS, DATABASE-DESIGN).
3. This document.
4. Local convenience. Never.

## 2. Naming

| Item                     | Convention                          | Example                          | Source                                 |
| ------------------------ | ----------------------------------- | -------------------------------- | -------------------------------------- |
| Database tables          | plural snake_case                   | `student_enrollments`            | SCHEMA §Recommended conventions        |
| Columns                  | snake_case                          | `tenant_id`, `created_at`        | SCHEMA                                 |
| Primary keys             | UUID named `id`                     | `id uuid`                        | DATABASE §1                            |
| Foreign keys             | `{referenced_singular}_id`          | `student_id`                     | Recommendation                         |
| Constraints              | `uq_`, `fk_`, `ck_`, `ix_` prefixes | `uq_students_tenant_number`      | SCHEMA examples                        |
| Timestamps               | `*_at` (timestamptz), dates `*_on`  | `submitted_at`, `starts_on`      | DATABASE §3                            |
| Status values            | lowercase snake_case strings        | `offer_issued`                   | CORE (state names)                     |
| TypeScript files         | kebab-case                          | `student-enrollment.service.ts`  | Recommendation                         |
| TypeScript types/classes | PascalCase                          | `StudentEnrollment`              | Recommendation                         |
| Functions and variables  | camelCase                           | `registerCourse`                 | Recommendation                         |
| Constants                | UPPER_SNAKE                         | `MAX_BULK_RECORDS`               | Recommendation                         |
| React components         | PascalCase files and names          | `StudentProfileCard.tsx`         | Recommendation                         |
| API paths                | kebab-case, plural nouns            | `/course-offerings`              | API-CONTRACTS §4                       |
| JSON fields              | camelCase                           | `studentNumber`                  | API-CONTRACTS §5                       |
| Error codes              | UPPER_SNAKE                         | `VALIDATION_ERROR`               | API-CONTRACTS §3                       |
| Permission codes         | `module.resource.action`            | `sis.student.update`             | Recommendation (no source list exists) |
| Events                   | `domain.aggregate.verb` past tense  | `admission.application.accepted` | SYSTEM-ARCHITECTURE §7                 |

**Spelling:** the source uses American spelling in identifiers (`enrollment`, `authorization`). Use it in code and in identifiers. Prose in documents may follow the source. This prevents `enrolment` and `enrollment` both appearing.

## 3. Repository and module structure

- Create folders only when the prompt that needs them starts (`03` §3).
- Each domain module is a folder under `apps/api/src/modules/{module}` containing `controllers/`, `application/`, `domain/`, `repositories/`, `dto/`, `events/`, `index.ts` (public surface).
- Only `index.ts` is importable from another module. Deep imports are forbidden (lint rule, recommendation).
- Files over about 400 lines, or classes with more than about 10 public methods, are a review trigger, not an automatic failure.
- Shared code: `packages/` contains primitives and contracts. A helper that encodes a business rule belongs in its module.

## 4. TypeScript

- `strict: true`, `noImplicitAny`, `strictNullChecks`. (TECHNOLOGY-STACK "TypeScript strict mode".)
- `any` is forbidden unless the line carries a comment with a justification and a ticket reference. Reviewers reject unexplained `any` (TECHNOLOGY-STACK).
- `unknown` is preferred at boundaries; narrow it with a validator.
- Money and marks use decimal types or strings, never JavaScript `number` arithmetic (see §7.5).
- Discriminated unions for state machines; exhaustive `switch` with a `never` check.
- No non-null assertion (`!`) without a justification comment.

## 5. Validation and DTOs

- Every HTTP input is validated at the boundary with a runtime schema (Zod or class-validator, one chosen in prompt 02 and then fixed). The choice is recorded in `09` as REC-03.
- Shared request and response schemas live in `packages/validation`; the API and web app import the same schema.
- Unknown properties are rejected, not silently dropped, on write endpoints.
- Frontend type checks and validation are a convenience. The API validates again (`TECHNOLOGY-STACK`, brief §8.2).
- Internal ORM models are never returned directly. Map to a response DTO (API-CONTRACTS §9).
- Nullability is explicit. Optional fields are `T | undefined` in TypeScript and nullable in the database only where the domain allows it.

## 6. API standards

Source: API-CONTRACTS §1–9.

- Base path `/api/v1`. Breaking changes create a new version.
- JSON, ISO 8601 timestamps with offset, UUID identifiers.
- Envelope: `{ success, data, meta: { requestId, nextCursor } }`; errors as in API-CONTRACTS §3.
- **Pagination:** cursor-based for collections that can grow. Default page size 25, maximum 100 (recommendation; source says "cursor pagination" without numbers).
- **Filtering and sorting:** allowlisted fields per endpoint only. Unknown filter fields return `400`.
- **Idempotency:** `Idempotency-Key` header required on payment order creation, webhook-derived operations, bulk upserts, imports and every other critical create. Keys are stored with tenant id, user id, endpoint and request hash for at least 24 hours (recommendation). A reused key with a different body returns `409`. **Gap:** no idempotency-key table in DATABASE-DESIGN.
- **Rate limits:** per IP for unauthenticated routes and per user and per tenant for authenticated routes. Returns `429`.
- **Status codes:** API-CONTRACTS §8 is the list. Use `404` for concealed resources.
- **Correlation:** `X-Request-Id` accepted from the edge, generated if absent, echoed in `meta.requestId` and all logs.
- **Bulk operations:** declare maximum batch size; prefer all-or-nothing; if partial acceptance is supported, return row-level errors (API-CONTRACTS §6).
- **Documentation:** an OpenAPI 3.x file is generated from code or maintained alongside it and checked in CI for drift (API-CONTRACTS §9). The repository currently has none.
- **Contract tests** for each critical endpoint and each provider adapter.

## 7. Database standards

Source: DATABASE-DESIGN §1, §4–7; SCHEMA-IMPLEMENTATION-NOTES.

1. Every tenant-owned table has `tenant_id uuid NOT NULL`.
2. `UNIQUE (tenant_id, id)` on every tenant-owned parent; child tables reference parents with `FOREIGN KEY (tenant_id, parent_id)`.
3. RLS enabled and forced on every tenant-owned table, in the same migration that creates the table. A table without RLS is a review failure.
4. `created_at`, `updated_at` (timestamptz) on mutable tables; `created_by`, `updated_by` where meaningful.
5. **Money:** `numeric(14,2)` for amounts and a currency code. Non-negative checks. No floating-point column types anywhere money or marks are stored.
6. **Marks and grades:** `numeric` with an explicit precision defined per component; bounds enforced with `CHECK` (DATABASE §4).
7. **Timestamps:** UTC in storage; institution timezone only for display and for recurrence rules.
8. **Soft delete:** not used for financial ledger entries, published results or audit events. Elsewhere it needs a documented reason. Prefer a status field.
9. **Append-only tables** (audit, journals, publications, attendance corrections): the application role has INSERT and SELECT only. UPDATE and DELETE are revoked and tested.
10. **Constraints first:** invariants that can be expressed as constraints are constraints. Examples: unique active registration, unique attendance record per session and student, unique provider reference.
11. **Indexes:** added from measured query plans (`EXPLAIN (ANALYZE, BUFFERS)`), not speculatively. Each tenant-owned index leads with `tenant_id` unless a partial index justifies otherwise.
12. **Migrations:** Prisma-generated migrations are reviewed. Raw SQL (RLS policies, partial indexes, composite constraints, deferred triggers) lives in reviewed migration files. Never edit an applied migration; add a new one.
13. **Expand and contract:** additive first, backfill in bounded batches, switch reads and writes, remove old columns in a later release (SCHEMA "Migration policy").
14. **Transactions:** keep them short; no network calls inside a transaction (PERFORMANCE §4).
15. **Concurrency:** capacity-limited actions use row locks or conditional updates (CORE §4). Optimistic version columns for editable records where two users may edit the same row.
16. **Naming check:** a migration lint verifies naming and the presence of tenant and RLS statements for new tables (recommendation).

## 8. Error handling

- Domain errors are typed classes with stable codes (for example `CAPACITY_EXCEEDED`, `TRANSITION_NOT_ALLOWED`). They map to HTTP status in one place.
- Never return stack traces, SQL text, provider raw responses or internal hostnames (API-CONTRACTS §3).
- No silent `catch`. Every catch either rethrows with context, converts to a domain error, or records a structured log with the correlation id (TECHNOLOGY-STACK "No silent catch blocks").
- Unknown errors become `500` with `INTERNAL_ERROR` and a request id.
- Dependency outages return `503` with a retry hint where safe.

## 9. Testing standards

Source: TESTING-AND-DEFINITION-OF-DONE §1–5.

- **Test data is synthetic.** No production data in tests, fixtures, screenshots or logs. Realistic-looking names must be generated, not copied.
- **Layers:** unit (domain rules, calculations), integration (real PostgreSQL, real queue, provider sandbox or recorded fixture), contract (OpenAPI and adapters), E2E (role journeys in Playwright), security (tenancy ISO suite, IDOR, webhook, upload), performance (k6), recovery (restore drill).
- **Real database:** integration tests run against PostgreSQL, not an in-memory double. Repository tests verify read-after-write.
- **No mocks for the thing under test.** A fixture is not evidence of an integration.
- **Determinism:** calculations (grading, merit ordering, attendance percentage) use fixed inputs and expected outputs approved by the institution (PRD §12). Ties are tested.
- **Concurrency tests** for capacity, idempotency and webhook duplication use parallel requests, not sequential ones.
- **Coverage:** no numeric coverage target is in the source. Recommendation: coverage is not a gate; the domain test matrix (TESTING §3) is.
- **Flaky tests** are fixed or quarantined with an owner and a deadline. Never retried silently to pass.
- **Test names** state the behaviour: `rejects duplicate webhook for same provider reference`.

## 10. Logging, audit and observability

- Structured JSON logs with `requestId`, `tenantId` (only where needed and safe), `userId` (pseudonymous id), level, module and event name (PERFORMANCE §7).
- **Never log:** passwords, tokens, session ids, full national identifiers, bank details, full payment payloads, document contents, or unmasked contact details (SECURITY §2, §5).
- **Audit events** are written in the same transaction as the change they describe (CORE §1). Required fields: actor, membership, tenant, scope, action, resource, timestamp, correlation id, before and after values for sensitive changes (redacted), reason or approval reference (SECURITY §6).
- **Metrics:** request rate, latency, error rate; queue age and depth; business metrics for admission, attendance, payment and result processing (PERFORMANCE §7).
- **Traces:** OpenTelemetry spans across API, DB and worker, with the same correlation id.

## 11. Frontend standards

Source: TESTING and brief §8.5; partly recommendation.

- **Business logic is not in components.** Components render; hooks call the API client; rules come from the server.
- **Server state** is fetched through a single data-fetching layer with cache keys that include the tenant. Client-only state is for UI concerns (open dialogs, form drafts).
- **Browser storage is never the source of truth** for institutional records (AI-GUIDELINES). Drafts may be stored locally only with an explicit "unsaved draft" label and tenant scope.
- **Every data view** has loading, error, empty and forbidden states (TESTING §4 definition of done).
- **Forms** use the shared validation schema; errors map to fields using the API `details` array.
- **Accessibility:** WCAG 2.2 AA target (PRD §10). Keyboard operation, visible focus, labels, colour contrast, and screen-reader names for icon buttons. Verified with axe in Playwright (recommendation).
- **Responsive:** the portal works at tablet and phone widths before mobile apps exist (PRD P2; roadmap Phase 6).
- **Permission-aware rendering** hides controls the user cannot use, and the server still enforces the rule.
- **Design system:** `packages/ui` components are reused. A new component is added only when no existing one fits.
- **Routing and layouts:** one layout per role family; tenant host and branding applied at the layout level.
- **Date and money display:** dates shown in the institution timezone; money formatted with the tenant currency.

## 12. Documentation

- Each module has a short `README.md` in its folder: purpose, public interface, invariants, related requirement ids, and ADR references.
- Public API changes update `docs/` or the OpenAPI file in the same pull request (TESTING §5).
- ADRs for each significant decision, in `09-ARCHITECTURE_DECISION_RECORD.md` format.
- A change to a requirement is recorded in the traceability matrix (`10`).

## 13. Configuration

- Environment variables are typed and validated at process start. A missing required variable stops the process with a clear message that names the variable but never prints its value.
- Each variable documented in `.env.example` with a placeholder value, never a real credential.
- Secrets come from Secrets Manager in deployed environments (SECURITY §5).
- Feature flags are read from configuration with a default of **off** for any unfinished module.
- No environment-specific branches in business code.

## 14. Dependencies

- New dependencies require a reason written in the PR: what it does, why an existing dependency or code cannot, licence, maintenance status.
- Do not add a dependency "because it is popular" (brief §6.3).
- Pin major versions. Lockfile committed. Automated dependency and vulnerability scanning in CI (TECHNOLOGY-STACK).
- A library may not be silently replaced (AI-GUIDELINES).

## 15. Pull request and review rules

- One bounded scope per pull request (TESTING §5). No unrelated refactor.
- PR checklist from TESTING §5 is copied into the PR template.
- Changes to auth, tenancy, finance, results, migrations or RLS require review by a second engineer and, for finance and results, a domain sign-off.
- A PR that changes a published or posted record's behaviour requires a rollback note.

## 16. Compliance with this document

Existing repository state: no code exists, so no code is currently non-compliant. The first implementation prompt (02) is the first to be measured against these rules.
