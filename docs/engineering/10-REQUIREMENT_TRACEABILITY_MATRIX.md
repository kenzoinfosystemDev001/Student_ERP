# 10 — Requirement Traceability Matrix

**Date:** 2026-12-23 · **Status:** Updated after Prompt 02. Tenancy database foundation is implemented and tested; everything else is still specified. The "Verified" column is filled only where evidence exists (see `PROMPT_02_EXECUTION_REPORT.md`).

Requirement IDs are created here and are stable. Source text is **not rewritten**; a requirement that is ambiguous is marked in §2 and kept as written.

ID scheme: `REQ-P0-nn` (PRD §7 P0 items), `REQ-NFR-nn` (PRD §10), `AC-nn` (PRD §12 acceptance), `INV-DOM-nn` (CORE invariants), `REQ-FEAT-…` (FEATURE-CATALOGUE items used by P0 domains).

Prompt numbers refer to the **approved execution order** (`11-MASTER_PROMPT_EXECUTION_GUIDE.md` §3, ADR-007, approved 2026-12-23). The `06a` and `06b` labels are the attendance and examination halves of prompt 06.

---

## 1. P0 requirements

| ID        | Requirement (source wording, shortened)                                   | Source                                                    | Domain                             | Architecture component                             | Prompt                                                   | Acceptance criteria                                                                                                    | Verification method                                         | Priority | Status                                                                                                     |
| --------- | ------------------------------------------------------------------------- | --------------------------------------------------------- | ---------------------------------- | -------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------- |
| REQ-P0-01 | Tenant provisioning and institution configuration                         | PRD §7 P0-1; FEATURE "Platform and tenant administration" | Tenant, Institution                | Tenant module; tenant resolver                     | 02, 03                                                   | Two tenants provisioned independently (AC-01); provisioning idempotent                                                 | Integration test; provisioning replay test                  | P0       | Partly implemented in 02: database provisioning and lifecycle (no API or UI; idempotent replay not tested) |
| REQ-P0-02 | Authentication, user management, role and permission administration       | PRD §7 P0-2; FEATURE "Identity and access"                | Identity                           | OIDC adapter; RBAC/ABAC service                    | 03                                                       | MFA for privileged roles; default deny; session revocation                                                             | Authorisation matrix (`06` §3); login tests                 | P0       | Specified; provider not chosen                                                                             |
| REQ-P0-03 | Campus, department, programme, batch, academic year and term setup        | PRD §7 P0-3; DATABASE "Institution structure"             | Institution                        | Institution module                                 | 03                                                       | Codes unique in scope; valid date ranges (CHECK)                                                                       | DB constraint tests; unit tests                             | P0       | Specified                                                                                                  |
| REQ-P0-04 | Admission enquiry, application, documents, verification, offer, enrolment | PRD §7 P0-4; CORE §2; DATA-FLOW §3                        | Admissions                         | Admissions module; documents                       | 04                                                       | Full admission-to-enrolment journey passes UAT (AC-03)                                                                 | E2E Playwright; UAT script; state-transition tests          | P0       | Specified; fee step gated (ADR-008)                                                                        |
| REQ-P0-05 | SIS: student profile, guardian, academic history                          | PRD §7 P0-5; CORE §3                                      | SIS                                | SIS module                                         | 04                                                       | Student number unique per tenant; history preserved on transfer (INV-DOM-02)                                           | DB tests; transfer tests                                    | P0       | Specified                                                                                                  |
| REQ-P0-06 | Curriculum, course catalogue, offering, registration                      | PRD §7 P0-6; CORE §4                                      | Academics                          | Academics module                                   | 05                                                       | Capacity race test passes (no over-enrolment); prerequisites enforced                                                  | Concurrency integration test                                | P0       | Specified                                                                                                  |
| REQ-P0-07 | Faculty assignment and timetable                                          | PRD §7 P0-7; CORE §6                                      | Academics, Timetable               | Timetable module                                   | 05 (timetable)                                           | Clash detection; publish only valid schedule (INV-DOM-09)                                                              | Unit and integration tests                                  | P0       | Specified; order approved                                                                                  |
| REQ-P0-08 | Attendance sessions, records, correction workflow, reports                | PRD §7 P0-8; CORE §5; FEATURE "Attendance"                | Attendance                         | Attendance module                                  | 06a                                                      | Correction requires approval (AC-04); one record per student/session (INV-DOM-05)                                      | Approve/reject tests; unique-constraint tests               | P0       | Specified; order approved                                                                                  |
| REQ-P0-09 | Examination setup, registration, marks, grading, controlled publication   | PRD §7 P0-9; CORE §7; FEATURE "Examinations and results"  | Examination                        | Examination module; result engine                  | 06b                                                      | Marks submit→moderate→approve→publish with audit (AC-05); deterministic result (INV-DOM-07)                            | Golden-file tests against institution examples; audit tests | P0       | Specified; policy values pending (G-05)                                                                    |
| REQ-P0-10 | Fee structures, invoices, payments, receipts, reconciliation              | PRD §7 P0-10; CORE §8; FEATURE "Finance"                  | Finance                            | Finance module; payment adapter; ledger            | 07                                                       | No duplicate posting from duplicate callbacks (AC-06, INV-DOM-03); reconciliation matches settlement test data (AC-07) | Webhook tests; reconciliation tests; journal balance tests  | P0       | Specified                                                                                                  |
| REQ-P0-11 | Notifications, document management, dashboards, essential exports         | PRD §7 P0-11; SECURITY §7; CORE §10–11                    | Notification, Documents, Reporting | Notification adapters; document vault; read models | 08 (documents, notifications); 10 (analytics) (see C-04) | Notification failure does not reverse a transaction (INV-DOM-10); quarantined files unavailable (INV-DOM-08)           | Adapter contract tests; quarantine tests                    | P0       | Specified                                                                                                  |
| REQ-P0-12 | Audit logs, data import, backup, tenant isolation                         | PRD §7 P0-12; CORE §11; SECURITY §4, §6                   | Cross-cutting, Import              | Audit writer; import pipeline; backup              | 02 (audit, isolation); 04 (import); 11 (backup)          | Import reports row-level results (AC-08); backups restore (AC-09); zero cross-tenant exposure (REQ-NFR-05)             | ISO suite (`04` §13); restore drill                         | P0       | Specified                                                                                                  |

## 2. Non-functional requirements

| ID         | Requirement                                                  | Source       | Architecture component | Prompt                 | Acceptance                                    | Verification      | Status                                                                                                                                                                                       |
| ---------- | ------------------------------------------------------------ | ------------ | ---------------------- | ---------------------- | --------------------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| REQ-NFR-01 | 99.9% monthly availability, excluding maintenance            | PRD §10      | Deployment             | 11                     | Measured over window defined in `07` §2       | Uptime monitoring | Proposed; not approved                                                                                                                                                                       |
| REQ-NFR-02 | Common API read p95 < 300 ms                                 | PRD §10      | API, DB indexes        | 02 onward; measured 09 | Load test meets target                        | k6                | Proposed                                                                                                                                                                                     |
| REQ-NFR-03 | Dashboard p95 < 500 ms with precomputed aggregates           | PRD §10      | Read models, cache     | 10                     | Load test meets target                        | k6                | Proposed                                                                                                                                                                                     |
| REQ-NFR-04 | OWASP ASVS-aligned; no unresolved critical or high at launch | PRD §10      | Security controls      | 11                     | Scanner report; ASVS checklist                | Scanners; review  | Proposed (ASVS level pending)                                                                                                                                                                |
| REQ-NFR-05 | Zero unauthorised cross-tenant access                        | PRD §10, §11 | All                    | 02 onward              | ISO-01 to ISO-14 pass                         | ISO suite         | Partly verified: database-level ISO-02, 03, 04, 05, 06, 07 pass (47 DB tests). ISO-01 and ISO-08 to ISO-14 need API, cache, storage, jobs, search, webhooks or support grants, not yet built |
| REQ-NFR-06 | WCAG 2.2 AA target                                           | PRD §10      | Frontend               | 08                     | Axe checks; manual keyboard test              | Playwright + axe  | Specified                                                                                                                                                                                    |
| REQ-NFR-07 | RPO ≤ 15 min; RTO ≤ 4 h (proposed, subject to tested design) | PRD §10      | Backup                 | 11                     | Restore drill within targets                  | Restore exercise  | Proposed                                                                                                                                                                                     |
| REQ-NFR-08 | Structured logs, metrics, traces, alerts, correlation ids    | PRD §10      | Observability          | 02 onward              | Logs show correlation id; alert fired in test | Test run output   | Specified                                                                                                                                                                                    |
| REQ-NFR-09 | Horizontal API and worker scaling; tenant workload controls  | PRD §10      | Infrastructure         | 02, 11                 | Per-tenant limits tested                      | Load test         | Specified                                                                                                                                                                                    |

## 3. Acceptance criteria (PRD §12)

| ID    | Criterion (PRD §12)                                                     | Prompt    | Evidence required                                                                                   |
| ----- | ----------------------------------------------------------------------- | --------- | --------------------------------------------------------------------------------------------------- |
| AC-01 | Two test tenants provisioned independently                              | 02, 03    | Partly: two tenants provisioned in tests (`isolation.test.ts`); provisioning by script not yet done |
| AC-02 | Cross-tenant API, DB, cache, file and job isolation tests pass          | 02 onward | ISO suite output per release                                                                        |
| AC-03 | Full admission-to-enrolment journey passes UAT                          | 04        | UAT script signed by institution representative                                                     |
| AC-04 | Attendance corrections require authorised approval                      | 07        | Test: unapproved correction not applied                                                             |
| AC-05 | Exam marks submitted, moderated, approved, published with audit history | 06        | Audit rows for each step                                                                            |
| AC-06 | Duplicate payment callbacks cannot double-post                          | 07        | Duplicate-callback test: one journal                                                                |
| AC-07 | Fee reconciliation matches gateway settlement test data                 | 07        | Reconciliation report with zero unmatched rows against fixture                                      |
| AC-08 | Imports produce row-level validation and reconciliation reports         | 04        | Report for a fixture with known bad rows                                                            |
| AC-09 | Backups restore successfully in a documented exercise                   | 11        | Restore report; consistency checks                                                                  |
| AC-10 | Critical workflows have automated tests and operational dashboards      | 11        | Test run; dashboard links                                                                           |

## 4. Domain invariants (CORE-BUSINESS-LOGIC and DATABASE-DESIGN)

| ID         | Invariant                                                         | Source                | Enforcement                                                  | Prompt | Test                          |
| ---------- | ----------------------------------------------------------------- | --------------------- | ------------------------------------------------------------ | ------ | ----------------------------- |
| INV-DOM-01 | Admission decisions record actor, time, reason and policy version | CORE §2               | Application plus NOT NULL columns                            | 04     | Unit                          |
| INV-DOM-02 | Programme transfer creates new enrolment; old record unchanged    | CORE §3               | Application; history rows                                    | 04     | Integration                   |
| INV-DOM-03 | No duplicate provider transaction                                 | CORE §8; DATABASE §4  | UNIQUE (tenant_id, provider, provider_reference)             | 07     | Duplicate-webhook test        |
| INV-DOM-04 | No duplicate active course registration                           | CORE §4; DATABASE §4  | UNIQUE (tenant_id, offering_id, student_id) with active rule | 05     | Constraint test               |
| INV-DOM-05 | One attendance record per student per session                     | CORE §5; DATABASE §4  | UNIQUE (tenant_id, session_id, student_id)                   | 07     | Constraint test               |
| INV-DOM-06 | Capacity not exceeded under concurrency                           | CORE §4               | Row lock or conditional update                               | 05     | Parallel-request test         |
| INV-DOM-07 | Published results immutable; calculation deterministic            | CORE §7; DATABASE §3  | Publication versioning; grants; golden tests                 | 06     | Golden and immutability tests |
| INV-DOM-08 | Quarantined files unavailable                                     | DATABASE §3 Documents | Access check on scan status                                  | 08     | Upload test                   |
| INV-DOM-09 | Publish only valid timetable                                      | CORE §6               | Validation step before publish                               | 06     | Unit                          |
| INV-DOM-10 | Notification failure does not reverse a business transaction      | CORE §10              | Outbox separation                                            | 08     | Failure injection test        |
| INV-DOM-11 | Posted journals balance per currency                              | CORE §8               | Deferred constraint trigger (ADR-010)                        | 07     | Imbalance rejection test      |
| INV-DOM-12 | Posted entries immutable; corrections by reversal                 | CORE §8               | Revoked UPDATE/DELETE; reversing entries                     | 07     | Grant test; reversal test     |
| INV-DOM-13 | Attendance correction does not overwrite submitted value          | CORE §5               | Correction table; before and after stored                    | 07     | Approve/reject test           |
| INV-DOM-14 | Marks within component bounds                                     | CORE §7; DATABASE §4  | CHECK plus application validation                            | 06     | Boundary test                 |
| INV-DOM-15 | Offer acceptance and applicant conversion idempotent              | CORE §2               | Unique mapping; idempotency key                              | 04     | Retry test                    |

## 5. Feature requirements used by P0 domains

Only items that a P0 domain depends on. Others are in the P1 list.

| ID          | Requirement                                                              | Source                                                     | Prompt   | Status                                      |
| ----------- | ------------------------------------------------------------------------ | ---------------------------------------------------------- | -------- | ------------------------------------------- |
| REQ-FEAT-01 | Login history, session revocation, security events                       | FEATURE "Identity and access"                              | 03       | Specified; no table (§6 G-A)                |
| REQ-FEAT-02 | Campus, department and programme scope                                   | FEATURE; PRD §9                                            | 03       | Specified; no table (G-C)                   |
| REQ-FEAT-03 | Configurable application forms and required documents                    | FEATURE "Admissions"                                       | 04       | Specified; no table                         |
| REQ-FEAT-04 | Eligibility rules versioned by intake or programme                       | CORE §2                                                    | 04       | Specified; no table for eligibility rules   |
| REQ-FEAT-05 | Merit list, selection, waitlist, seat allocation                         | FEATURE "Admissions"; API `/admissions/merit-list-runs`    | 04       | Specified; no table (G-H)                   |
| REQ-FEAT-06 | Hall ticket generation                                                   | FEATURE "Examinations and results"                         | 06       | Specified; no table                         |
| REQ-FEAT-07 | Fee concessions and scholarships with reason, authority and audit        | PRD §9                                                     | 07       | Specified; no table (G-J)                   |
| REQ-FEAT-08 | Moderation preserves original value, adjusted value, reason and approver | CORE §7                                                    | 06       | Specified; columns missing (G-K)            |
| REQ-FEAT-09 | Certificates: templates, issuance, revocation, verification              | FEATURE "Communication and documents"; API `/certificates` | 08 or 10 | Specified; no table (G-I)                   |
| REQ-FEAT-10 | Notification templates, audience rules, preferences                      | FEATURE                                                    | 08       | Partial: `notification_messages` only (G-F) |
| REQ-FEAT-11 | Institution-defined custom fields                                        | FEATURE "Student Information System"                       | 04       | Specified; no table (G-E)                   |
| REQ-FEAT-12 | Attendance policy threshold and version                                  | FEATURE "Attendance"; CORE §5                              | 07       | Specified; no table (G-L)                   |

## 6. Missing tables and mechanisms (G-series)

These are required by a requirement above but absent from DATABASE-DESIGN.md. Each is added by the owning prompt with a migration.

| ID  | Missing item                                                                                            | Needed by               | Source of need                                 |
| --- | ------------------------------------------------------------------------------------------------------- | ----------------------- | ---------------------------------------------- |
| G-A | `user_sessions`, `login_events`, `security_events`                                                      | 03                      | FEATURE Identity; SECURITY §2                  |
| G-B | `idempotency_keys`                                                                                      | 02 (foundation)         | API-CONTRACTS §1; `01` R-06                    |
| G-C | `membership_scopes` (campus, department, programme)                                                     | 03                      | PRD §9; FEATURE scope                          |
| G-D | `support_access_grants`                                                                                 | 03 or 11                | FEATURE "Platform support access"; SECURITY §3 |
| G-E | `custom_field_definitions` and values                                                                   | 04                      | FEATURE SIS                                    |
| G-F | `notification_templates`, `notification_preferences`                                                    | 08                      | FEATURE Communication                          |
| G-G | `tenant_feature_flags`                                                                                  | 02                      | `04` §4; `05` §13                              |
| G-H | `merit_list_runs`, `merit_ranks`, `seat_allocations`, `waitlist_entries`                                | 04                      | FEATURE Admissions                             |
| G-I | `certificate_templates`, `certificates`                                                                 | 08 or 10                | FEATURE; API `/certificates`                   |
| G-J | `fee_assignments`, `fee_concessions`, `scholarships` with reason and approval fields                    | 07                      | PRD §9; API `/fee-assignments`                 |
| G-K | `exam_marks` moderation columns: `original_marks`, `adjusted_marks`, `adjustment_reason`, `adjusted_by` | 06                      | CORE §7                                        |
| G-L | `attendance_policies` (versioned)                                                                       | 07                      | CORE §5; FEATURE                               |
| G-M | `hall_tickets`                                                                                          | 06                      | FEATURE                                        |
| G-N | `consent_records`, `privacy_requests`, `retention_policies`, `legal_holds`                              | 03 (consent), 11 (rest) | SECURITY §9; DATABASE §8                       |
| G-O | `processed_events` needs `tenant_id` and RLS                                                            | 02                      | `02` S-05; SYSTEM-ARCH §7                      |
| G-P | `audit_events` policy for platform actors with NULL tenant                                              | 02                      | `04` §9.9                                      |
| G-Q | `roles` with NULL `tenant_id` needs explicit RLS policy                                                 | 03                      | `04` §5, §9.9                                  |
| G-R | Journal balance deferred constraint trigger                                                             | 07                      | ADR-010; INV-DOM-11                            |

## 7. Duplicates, ambiguities and missing acceptance criteria

**Duplicates (consistent; merge in one ID):**

- Attendance correction approval: PRD P0-8, FEATURE "Attendance", CORE §5, DATA-FLOW §4, API `/attendance/corrections`. Treated as one requirement, REQ-P0-08.
- Tenant isolation: PRD §10, §11, SECURITY §4, TESTING §2. Treated as REQ-NFR-05.
- Payment callback idempotency: PRD §9, CORE §8, API §7, TESTING §3. Treated as INV-DOM-03 and AC-06.

**Ambiguous (needs owner decision):**

- "Results visibility policy" (FEATURE "Examinations") — who sees which result, when.
- "Institution-defined" attendance statuses — no list given.
- "Role-specific operational dashboards" — no list of metrics per role.
- "Bulk communication with approval" — approver role undefined.
- "Controlled offline capture" for attendance — no sync rules.
- "Eligibility rules" — no examples.
- Late fee and waiver rules (FEATURE "Invoice, installment, due date, late fee and waiver") — no formula or approver.
- "Accreditation evidence exports" — no format.
- "Tenant-specific domain / subdomain mapping" — whether custom domains are P0 (`04` T-05).

**Missing acceptance criteria:** most FEATURE-CATALOGUE entries have no acceptance criteria. Examples: hall tickets, certificate verification, merit list determinism, timetable change notifications, grievance SLA. Owners must write them before the owning prompt begins.

**High-risk requirements:** payment callbacks (INV-DOM-03, -11, AC-06, AC-07); published results (INV-DOM-07); tenant isolation (REQ-NFR-05); identity and MFA (REQ-P0-02); data protection and residency (G-02, SECURITY §9); support access (G-D).

**Requirements needing institutional configuration (must not be hard-coded):** academic calendar and terms; grading schemes and rounding; attendance inclusion rules; fee structures and late rules; refund rules; roles and workflows within platform limits (PRD §9); notification templates; custom fields; certificate templates.

## 8. Verification status summary

| Category                  | Count | Verified by execution |
| ------------------------- | ----- | --------------------- |
| P0 requirements           | 12    | 0                     |
| NFRs                      | 9     | 0                     |
| Acceptance criteria       | 10    | 0                     |
| Domain invariants         | 15    | 0                     |
| Feature requirements      | 12    | 0                     |
| Missing tables (G-series) | 18    | n/a (not yet created) |

No requirement is verified. This matrix is a plan.
