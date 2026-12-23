# 11 — Master Prompt Execution Guide (Prompts 02–11)

**Date:** 2026-12-23 · **Status:** The **revised order in §3 was approved by the user on 2026-12-23** and is the execution order for prompts 02–11 (ADR-007). §2 is the original brief order, kept for reference and superseded.

Every prompt uses the same pre-work, verification and reporting rules (§5–§8). A prompt is complete only when §8 evidence exists.

---

## 1. How to use this guide

1. Read the prompt's row in §4.
2. Read the documents it names (`01`–`10`, and the source folders).
3. Run the pre-implementation checks (§5).
4. Plan, and get the plan approved if the prompt touches an _approval_ item in `01` §9.
5. Implement only the scope in §4. Anything else goes to a later prompt.
6. Run the verification in §6 and record the output.
7. Update documents (§7) and produce the report (§8).

## 2. Original order (brief's 11-prompt sequence; superseded by §3)

| Order | Prompt                                                               | Responsibility (brief §14) | Blocking dependency                                        |
| ----- | -------------------------------------------------------------------- | -------------------------- | ---------------------------------------------------------- |
| 01    | Product understanding, repository architecture and engineering rules | Done by this set           | —                                                          |
| 02    | Monorepo, infrastructure, database foundation, multi-tenancy         | Foundation                 | Approval of ADR-003, G-02 (region) before production infra |
| 03    | Authentication, RBAC/ABAC, institutional administration              | Identity                   | Identity provider selected (G-01)                          |
| 04    | Admission, Student SIS, data migration                               | Admissions                 | 03                                                         |
| 05    | Academic curriculum, course registration, attendance                 | Academics                  | 04; **timetable not yet available (C-02)**                 |
| 06    | Timetable, examinations and result engine                            | Timetable and results      | 05                                                         |
| 07    | Finance, payment gateway, accounting ledger                          | Finance                    | 04 (students), 05 (registrations)                          |
| 08    | Student, faculty, parent and admin portals                           | Portals                    | 03–07                                                      |
| 09    | LMS, placements, campus expansion                                    | P1 modules                 | 08; signed pilot demand (ROADMAP Phase 7)                  |
| 10    | Integrations, AI, analytics, accreditation                           | Intelligence               | 02–09 read models; AI governance (CORE §12)                |
| 11    | Security, performance, production hardening, deployment              | Hardening                  | All prior prompts                                          |

## 3. Execution order (approved 2026-12-23, ADR-007)

Validation (§9) found two incorrect dependencies (attendance before timetable; admission fee before finance). The revision keeps the eleven numbers and the phase intent, and moves content:

| Order | Prompt                                                                           | Content in revised order                                                                                                                                              | Change from brief                                   |
| ----- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| 02    | Foundation and tenancy                                                           | As brief, plus `.gitignore`, idempotency keys, feature flags, pre-tenant lookup path                                                                                  | Added items                                         |
| 03    | Identity and institution                                                         | As brief, plus membership scopes, support grants, platform roles                                                                                                      | Added items                                         |
| 04    | Admission and SIS                                                                | As brief; application-fee step behind a flag until 07 (ADR-008)                                                                                                       | Fee step gated                                      |
| 05    | Academics and timetable                                                          | Curriculum, courses, offerings, registration, faculty assignment, **timetable slots and publish**                                                                     | Timetable moved **in**                              |
| 06    | Attendance and examination (two sub-deliverables, 06a attendance then 06b exams) | 06a: sessions from published timetable, marking, corrections. 06b: exam registration, eligibility from attendance policy, marks, moderation, result runs, publication | Attendance moved in; exam now depends on attendance |
| 07    | Finance and payments                                                             | As brief; application and exam fees activated here                                                                                                                    | Unchanged position                                  |
| 08    | Portals and communications                                                       | As brief; basic dashboards per module (C-04)                                                                                                                          | Dashboards start here                               |
| 09    | Campus modules (P1)                                                              | As brief                                                                                                                                                              | Unchanged                                           |
| 10    | Integrations, AI, analytics, accreditation                                       | As brief; advanced analytics and read models                                                                                                                          | Unchanged                                           |
| 11    | Security, performance, hardening, deployment                                     | As brief                                                                                                                                                              | Unchanged                                           |

**Why 06 combines two domains.** AI-GUIDELINES says not to combine multiple high-risk domains in one agent task. Attendance and examinations are both high-risk. Splitting them needs one extra prompt, which the brief's eleven-prompt structure does not contain. Options for approval: (a) keep 06a and 06b as separately reviewed sub-deliverables with separate PRs; (b) add a prompt and renumber 07–11. Recommendation: (a).

Approved: this order governs prompts 02–11. The brief document itself is unchanged. Option (a) was approved for the 06a/06b split, as recommended.

## 4. Per-prompt specifications

Scope items are what the prompt builds. Out-of-scope items belong to a later prompt. Completion criteria are evidence requirements.

### Prompt 02 — Foundation, database and multi-tenancy

- **Objective:** a deployable, empty, secure SaaS skeleton that proves tenant isolation before any business module exists.
- **Scope:** `.gitignore` and `.env.example` first; monorepo layout for the folders actually needed (`03` §3); lint, typecheck, test and build tooling; CI pipeline (`08` §5); PostgreSQL with Prisma and reviewed SQL migrations; tenants and tenant domains; tenant context via `set_config` (ADR-011); RLS on tenant tables; composite FK pattern; audit writer; transactional outbox and `processed_events` with `tenant_id` (G-O); idempotency-key store (G-B); feature flags (G-G); pre-tenant lookup functions (ADR-012); health and readiness endpoints; OpenAPI skeleton; ISO test suite (`04` §13).
- **Out of scope:** any business module; UI beyond a shell; real providers.
- **Prerequisites:** approval of ADR-003 default (G-03); region decision for infrastructure (G-02) or defer infra to 11 with local Docker only.
- **Outputs:** repository skeleton; migrations; RLS policies; ISO suite; CI config; `.gitignore`; README for each created folder.
- **Dependencies:** none beyond approvals.
- **Testing required:** migrations on empty DB; ISO-01 to ISO-14 for the tables that exist (ISO tests for tables added later are added with them); constraint tests; pooled-connection leak test (ISO-07).
- **Completion criteria:** AC-01 partial (two tenants provisioned by script); ISO suite green; `.gitignore` present before any `.env` could exist; no secrets in tracked files (secret scan output recorded).
- **Status after implementation (commit `2adf99c`):** met for `.gitignore`, `.env.example`, RLS, composite FKs, pooled-connection leak test, migrations on an empty DB, and the database ISO subset. **Not built, and deferred:** health and readiness endpoints, OpenAPI skeleton, Prisma, `apps/api` and `apps/web`, audit writer service, outbox and idempotency-key writers (tables exist, no code writes them yet), feature-flag evaluation, and the API-level ISO tests. Evidence: `PROMPT_02_EXECUTION_REPORT.md`.

### Prompt 03 — Identity, RBAC/ABAC and institution administration

- **Objective:** authenticated users with tenant-scoped, scope-limited permissions; institution structure.
- **Scope:** OIDC integration with the selected provider (G-01); user accounts, memberships, roles, permissions; membership scopes (G-C); MFA enforcement for privileged roles; sessions, login events and revocation (G-A); support grants (G-D, if approved); campus, department, programme, academic year, term, section; institution profile with timezone and currency.
- **Out of scope:** admissions, students, academic records.
- **Prerequisites:** 02 complete; identity provider selected (G-01); approval of support-grant workflow (ADR-013).
- **Outputs:** auth module; permission catalogue; authorisation matrix tests (`06` §3); institution module.
- **Dependencies:** 02.
- **Testing required:** login and MFA tests with the provider's test tenant; authorisation matrix; ISO suite; role change revokes session; default-deny test.
- **Completion criteria:** AC-01 full (two tenants provisioned independently and isolated); REQ-P0-02 verified; no bypass path for privileged access.

### Prompt 04 — Admission, SIS and import

- **Objective:** enquiry-to-enrolment flow producing one student record per accepted application.
- **Scope:** enquiries; configurable application forms and documents (G-E for custom fields); document upload with quarantine (documents module); eligibility rules versioned by intake (REQ-FEAT-04); verification; decisions with policy version; merit list runs (G-H); offers; acceptance; applicant-to-student conversion (idempotent); student profile, guardians, enrolment history, status transitions; import staging for students (`import_jobs`, `import_rows`) with preview and reconciliation.
- **Out of scope:** payment of application fees (ADR-008); academic registration; portals.
- **Prerequisites:** 03; document scanner adapter approved (malware scan provider is not named in source).
- **Outputs:** admissions and SIS modules; import pipeline; UAT script.
- **Testing required:** domain test matrix Admissions (`TESTING` §3); conversion retry test; duplicate application; import row validation (AC-08); ISO-01 to ISO-12 for new tables.
- **Completion criteria:** AC-03 (journey UAT by institution representative); AC-08; INV-DOM-01, -02, -15 verified.

### Prompt 05 — Academics and timetable

- **Objective:** curriculum, courses, offerings with safe registration, faculty assignment, and a validated timetable.
- **Scope:** courses, prerequisites, curriculum versions; course offerings with capacity; course registration with capacity locking (INV-DOM-04, -06); add, drop and withdrawal rules (policy-driven); faculty assignments; rooms; timetable versions, slots, clash checks; publish only valid versions (INV-DOM-09); change notifications queued (no delivery dependency).
- **Out of scope:** attendance marking; exam logic.
- **Prerequisites:** 04; registration and drop policy values approved (G-05).
- **Outputs:** academics and timetable modules; concurrency test harness.
- **Testing required:** capacity race test; prerequisite failure; credit limit; drop after deadline; clash detection; publish validation.
- **Completion criteria:** REQ-P0-06 and REQ-P0-07 verified; INV-DOM-04, -06, -09 verified.

### Prompt 06 — Attendance (06a) and examinations (06b)

- **Objective:** attendance on published timetable sessions with auditable corrections; exams with deterministic, versioned results.
- **Scope 06a:** attendance sessions from published timetable slots or authorised ad-hoc sessions; marking by assigned faculty only; bulk upsert with batch limit; submission lock; correction requests and approval (INV-DOM-13); attendance policy versions (G-L); reports.
- **Scope 06b:** examinations and components; exam registration and eligibility from attendance policy snapshot; marks entry and bounds (INV-DOM-14); moderation with original and adjusted values (G-K); grading schemes and result runs with immutable input snapshot; deterministic calculation; approval and publication (INV-DOM-07); corrections as new publication versions; revaluation requests; hall tickets (G-M).
- **Out of scope:** payments; LMS grading; analytics.
- **Prerequisites:** 05 (timetable, registration); grading, rounding, threshold and eligibility values approved with examples (G-05); result visibility policy (`01`/`10` ambiguity).
- **Outputs:** attendance and examination modules; golden-file test set from institution-approved examples.
- **Testing required:** TESTING §3 Attendance and Examination matrices in full; determinism (same snapshot, same result hash); rounding boundaries; published result correction version.
- **Completion criteria:** AC-04 and AC-05 verified; institution-approved test cases match exactly (ROADMAP Phase 4 exit).

### Prompt 07 — Finance, payments and ledger

- **Objective:** fee collection where every payment is verified, idempotent, allocated and posted to a balanced ledger.
- **Scope:** fee heads, structures, schedules; fee assignments (G-J), concessions and scholarships with reason and approval; invoices and instalments; payment orders with idempotency key; provider adapter; webhook receipt, signature verification, dedupe, out-of-order handling; allocation; receipts; refund requests (separate approval and execution); double-entry journals with balance enforcement (ADR-010, INV-DOM-11); immutable postings (INV-DOM-12); reconciliation runs against settlement data; application and exam fees activated (ADR-008).
- **Out of scope:** SaaS subscription billing (PRD §9 separation).
- **Prerequisites:** 04, 05; payment provider selected and sandbox credentials available in the developer's secret store; accounting code list approved.
- **Outputs:** finance module; webhook endpoint; reconciliation report.
- **Testing required:** TESTING §3 Finance matrix in full (duplicate, invalid signature, out-of-order, partial allocation, refund failure, reconciliation mismatch, journal imbalance); AC-06 and AC-07; concurrency test for duplicate webhooks run in parallel.
- **Completion criteria:** AC-06 and AC-07 verified with evidence output; no path marks an invoice paid from a browser redirect (CORE §8).

### Prompt 08 — Portals, communications and documents

- **Objective:** role-based experiences over the same APIs, with notifications and secure document access.
- **Scope:** student, faculty, parent and admin portals; guardian access revocable (SIS invariant); notifications with templates and preferences (G-F), delivery status and retries; bulk communication with approval; document download by signed URL; certificates (G-I); basic dashboards per module (C-04); WCAG 2.2 AA checks.
- **Out of scope:** LMS; advanced analytics.
- **Prerequisites:** 03–07; email and SMS provider sandboxes; decision on bulk-message approver (`10` §7).
- **Testing required:** E2E per role; accessibility checks; notification failure does not reverse a transaction (INV-DOM-10); ISO-09 and ISO-11; parent revoked access test.
- **Completion criteria:** role-based UAT passes (ROADMAP Phase 6 exit); every view has loading, error, empty and forbidden states (`05` §11).

### Prompt 09 — Campus modules (P1)

- **Objective:** only the modules the pilot has committed to, each meeting DoD.
- **Scope:** per signed pilot demand, from LMS, library, hostel, transport, placements, grievance, inventory, alumni (FEATURE "Optional campus modules").
- **Prerequisites:** signed module list from the pilot; 08 complete.
- **Rule:** no module is built without a requirement table entry (`10`) and an approved acceptance list. Unselected modules stay out of the code, not behind a disabled flag.
- **Completion criteria:** each committed module meets `TESTING` §4 DoD.

### Prompt 10 — Integrations, AI, analytics and accreditation

- **Objective:** approved integrations, analytics read models, AI assistance with human review, accreditation exports.
- **Scope:** read models with tenant-scoped refresh (REQ-NFR-03); analytics dashboards; accreditation evidence exports with source references; ABC/APAAR/NAD adapters **only** after institutional authorisation and an approved interface; AI OCR and assistant under CORE §12 guardrails (no autonomous decisions).
- **Prerequisites:** 02–09; AI data-processing approval (CORE §12); integration authorisations.
- **Testing required:** prompt-injection test cases for AI (`06` T14); cross-tenant retrieval tests; integration contract tests with recorded or sandbox responses (labelled as such).
- **Completion criteria:** AI features off by default; each integration has an authorisation record; analytics meet REQ-NFR-03 in measured tests.

### Prompt 11 — Security, performance, hardening and deployment

- **Objective:** evidence that the system meets its security, recovery and performance gates for the pilot.
- **Scope:** threat model review and updates; security scans and fixes; ASVS checklist; load tests (`07` §9); backup and restore drill (AC-09); DR runbook; monitoring dashboards and alerts (AC-10); production infrastructure (Terraform) in a separate AWS account; deployment pipeline with migration gates; rollback rehearsal; retention and legal hold implementation (G-N); incident runbooks and contacts.
- **Prerequisites:** 02–10; region and residency decisions; legal review on DPDP applicability (`06` §9).
- **Testing required:** full ISO suite; security gate (`06` §10); k6 scenarios; restore drill; deployment rehearsal in staging.
- **Completion criteria:** every release-gate row in `06` §10 has evidence; no unresolved critical or high finding without an approved exception; RPO and RTO proposed targets tested or marked not met.

## 5. Pre-implementation checks (every prompt)

1. `git status` clean or changes understood; branch named; no unrelated files.
2. Read the relevant documents and the prompt's row in §4.
3. Inspect the current implementation (for prompts after 02) and record its state.
4. Confirm prerequisites. If a prerequisite is pending approval, stop and report; do not invent the value.
5. List affected modules, tables, APIs, UI, events and permissions.
6. Write acceptance criteria for the scope, referencing REQ or AC IDs in `10`.
7. Identify tenant-isolation and authorisation implications and name the ISO tests affected.
8. Propose the implementation plan and the files to change. Keep it to the scope.

## 6. Verification (every prompt)

Each item needs command output or a recorded result. None may be claimed from reading code alone.

| Check             | Command category                                  | Evidence             |
| ----------------- | ------------------------------------------------- | -------------------- |
| Lint              | Project lint script                               | Output               |
| Typecheck         | Project typecheck script                          | Output               |
| Unit tests        | Project test runner                               | Counts and failures  |
| Integration tests | Against real PostgreSQL                           | Output               |
| Migrations        | Apply to empty DB and to a copy of previous state | Output and durations |
| Tenant isolation  | ISO suite                                         | Output               |
| Authorisation     | Matrix tests                                      | Output               |
| Build             | Production build                                  | Output               |
| Security          | Secret scan; dependency scan                      | Output               |
| Regression        | Full suite at prompt boundary                     | Output               |
| Read-after-write  | Repository test writes then reads                 | Output               |
| Manual UAT        | Scripted steps signed by a named reviewer role    | Signed record        |

If a check cannot run, the report says so and gives the reason. A failed check is reported as failed.

## 7. Documentation updates (every prompt)

- Update the traceability matrix (`10`): status of each REQ and AC touched.
- Update the ADR register (`09`) for any decision made, with status.
- Update the module README and the API documentation in the same change.
- Record new tables and migrations in the database documentation.
- Add or update the relevant ISO and domain test entries.

## 8. Completion report (every prompt)

The prompt's final report contains:

1. Scope implemented, and scope explicitly not implemented.
2. Files changed.
3. Migrations added, and whether each is reversible or forward-fix only.
4. API changes, with OpenAPI diff.
5. Tests executed, with exact command and result.
6. Build result.
7. Security and tenant-isolation checks, with ISO results.
8. Known limitations.
9. Manual UAT steps for the institution to repeat.
10. Rollback considerations.
11. Requirements moved from Specified to Verified, with evidence location.

## 9. Sequence validation (brief Phase K)

| Check                                                                 | Result       | Detail                                                                                                                                                              |
| --------------------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Missing prerequisite: identity provider before 03                     | Found        | G-01; must be decided before 03 starts                                                                                                                              |
| Missing prerequisite: region before production infrastructure         | Found        | G-02; infra work may proceed locally before decision                                                                                                                |
| Incorrect dependency: attendance (05) before timetable (06)           | **Found**    | Attendance sessions are created from timetable slots (FEATURE "Attendance"; CORE §5). Fixed in §3 (approved)                                                        |
| Incorrect dependency: admission fee (04) before finance (07)          | **Found**    | Admission journey requires fee confirmation where applicable (PRD §8). Fixed by feature gate (ADR-008, approved)                                                    |
| Incorrect dependency: examination (06) before attendance eligibility  | **Found**    | Eligibility uses attendance policy (FEATURE "Examinations"). Fixed in §3 (approved)                                                                                 |
| Dashboards (P0) placed in 10                                          | **Found**    | PRD §7 P0-11. Basic dashboards moved to 08 (approved)                                                                                                               |
| Feature gap: idempotency store before 02 is complete                  | Found        | Add in 02 (G-B)                                                                                                                                                     |
| Feature gap: support grants before any admin console                  | Found        | Add in 03 (G-D)                                                                                                                                                     |
| Feature gap: compliance (consent, retention) before data is collected | Found        | Consent in 03/04; retention in 11 is too late for data collected in 04. Recommendation: consent records in 04, retention schedule approved before 04 production use |
| Feature gap: LMS grading before exam engine                           | Not an issue | LMS is P1 in 09                                                                                                                                                     |

## 10. Remaining user decisions

Each decision blocks a named prompt. These are the only items to bring to the product owner:

| #   | Decision                                                                      | Blocks           | Reference |
| --- | ----------------------------------------------------------------------------- | ---------------- | --------- |
| D1  | Resolved: revised order (§3) approved on 2026-12-23, with the 06a/06b split   | —                | ADR-007   |
| D2  | Identity provider                                                             | 03               | G-01      |
| D3  | Cloud region and data residency                                               | 11 (production)  | G-02      |
| D4  | Tenancy default and enterprise path                                           | 02               | G-03      |
| D5  | Is application fee P0, or deferred until finance                              | 04               | ADR-008   |
| D6  | Attendance and grading policy values, with institution examples               | 06               | G-05      |
| D7  | Support-grant workflow and maximum duration                                   | 03               | T-04      |
| D8  | Bulk-communication approver                                                   | 08               | `10` §7   |
| D9  | Retention periods and legal review                                            | 04 (consent), 11 | G-06      |
| D10 | Whether the blueprint's 99.9% and RPO/RTO targets are contractual or internal | 11               | PERF-D2   |
