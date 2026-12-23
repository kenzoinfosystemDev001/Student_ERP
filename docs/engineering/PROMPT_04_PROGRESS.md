# Prompt 04 — Progress (Admissions and SIS)

Last updated: 2026-12-23 · Branch `docs/engineering-governance` · Migration `0004_admissions_and_sis.sql`

## Stage status

| Stage                                | Scope                                                       | Status                                                                                                            |
| ------------------------------------ | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 1. Dependency audit                  | Prompts 01 to 03 verified against code                      | Done. Recorded in `PROMPT_04_DEPENDENCY_AUDIT.md`. Prompt 03 authentication and route authorization are missing.  |
| 2. Domain and database design        | Domain notes, schema, status engine, integrity rules, tests | Done for the foundation (see below).                                                                              |
| 3. Admission sessions and programmes | Session and offering tables and rules                       | Database only. No API.                                                                                            |
| 4. Enquiries and applicants          | Tables and rules                                            | Database only. No API.                                                                                            |
| 5. Application submission            | Choices, draft lock, submission rules                       | Database only. No API, no draft-save endpoint, no document upload.                                                |
| 6. Application processing            | Documents, eligibility, review                              | Not started. Needs a document storage decision.                                                                   |
| 7. Merit and selection               | Merit lists and scoring                                     | Not started.                                                                                                      |
| 8. Offers and confirmation           | Offers and acceptance                                       | Status path exists. No offer tables and no API.                                                                   |
| 9. Student Information System        | Student master, identifiers, lifecycle                      | Database only: students, lifecycle, history, identifiers. No API.                                                 |
| 10. Enrollment engine                | Applicant-to-student conversion                             | Database guarantees (deferred student check, enrollment checks, concurrency). The transactional API is not built. |
| 11. Student data migration           | Imports                                                     | Not started.                                                                                                      |
| 12. Frontend                         | Staff and applicant screens                                 | Not started.                                                                                                      |
| 13. Security and notifications       | Authorization on routes, notifications                      | Blocked on Prompt 03 Stages 3 to 5.                                                                               |
| 14. Testing and hardening            |                                                             | Database tests added; see below.                                                                                  |
| 15. Documentation and readiness      |                                                             | This file. The Prompt 04 execution report is not written.                                                         |

## What is implemented (database)

- Status engine: 22 application statuses and 9 student statuses as reference data, with allowed transitions. The database rejects any other move. Every change is recorded in append-only history with the acting user and reason, when the API provides them.
- Applications: must start as DRAFT, need at least one programme choice and an open session inside its window to be submitted, and are locked after submission (choices cannot change, and identifiers cannot be updated by the runtime role).
- Duplicate rule: one open application per applicant per session, enforced by a partial unique index.
- Enrollment: one enrollment per application, one per student per session, and one student per applicant. Composite foreign keys keep the student, application and applicant linked. A student without an enrollment is rejected at commit. An application cannot become ENROLLED without an enrollment.
- Numbering: `erp_private.next_identifier_value` issues consecutive numbers per scope, safe under concurrent requests.
- Tenant isolation: every tenant table has forced row-level security. Writes require an active tenant.

## Tests

- `packages/database/tests/admissions.test.ts`: 49 tests against real PostgreSQL as the runtime role. They cover session and offering rules, application creation and duplicates, the choice lock, submission rules, the status engine, enquiries and applicants, counters (including 12 concurrent requests), the enrollment transaction (including a concurrent double enrollment), student lifecycle and history, and cross-institution isolation.
- `packages/database/tests/migrations.test.ts`: the migration-history expectations now count four migrations.

Last full run: config 7 passed, database 124 passed, API 11 passed. Lint, typecheck, build and format pass.

## Not built, and why

- **API write endpoints and staff screens.** They need authenticated staff and route authorization. Prompt 03 Stages 3 to 5 are not built, so exposing writes would make admissions data writable by anyone who can reach a host.
- **Applicant login.** Needs an applicant authentication decision.
- **Documents, eligibility, merit, offers, payments, imports.** Each needs a decision or a later migration. Payments need a provider (ADR-008 fee gating is approved, but no provider is configured).

## Open decisions

1. Staff identity provider (G-01).
2. Applicant authentication method.
3. Document storage provider and malware scanning.
4. Payment provider, and whether application fees are required.
5. Retention periods for rejected applications and documents (DPDP and institution policy).
</content>
