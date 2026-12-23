# 01 — Project Understanding

**Status:** Master Prompt 01 output · **Date:** 2026-12-23 · **Source of truth:** the numbered documentation folders in this repository (listed in §11).

This document states what the Student ERP is, who uses it, what it must do, how the domains depend on each other, and where the source documents disagree. It does not add requirements. Anything not written in the source documents is labelled as an assumption or recommendation.

---

## 1. Repository reality (evidence)

The repository contains **documentation only**. Verified by inspection on 2026-12-23:

- Git: branch `main`, one commit (`8a47372 first commit`), clean working tree.
- Files: 17 tracked files (16 Markdown/JSON documents plus `PACKAGE-MANIFEST.json`), about 2,064 lines.
- Absent: source code, `package.json` or any lockfile, Prisma schema, migrations, OpenAPI file, CI workflows, Dockerfiles, Terraform, `.env.example`, `.gitignore`, tests.

Consequence: every statement about "what exists" in this governance set means "what is specified", not "what is built". Nothing has been implemented or verified.

## 2. Product overview

A secure, configurable, **multi-tenant SaaS Student ERP for colleges** (MASTER-PRD §1). It covers the student lifecycle from enquiry and admission through enrolment, academics, attendance, examinations, fees, graduation and alumni engagement, plus role-based portals for administrators, faculty, finance, students and optionally parents.

Scope tiers (MASTER-PRD §7):

- **P0 — pilot / core ERP** (12 items): tenant provisioning and configuration; authentication, users and RBAC administration; campus/department/programme/batch/year/term setup; admissions; SIS; curriculum and course registration; faculty assignment and timetable; attendance; examinations and controlled publication; fees, payments, receipts and reconciliation; notifications, documents, dashboards and exports; audit, data import, backup and tenant isolation.
- **P1 — institutional operations:** LMS, library, hostel, transport, grievance/support, placements, inventory, alumni, advanced analytics and accreditation evidence.
- **P2 — advanced / enterprise:** native mobile apps, advanced AI, multi-campus benchmarking, dedicated database tier, integration marketplace, research/grants.

## 3. Business model and tenant structure

- **Buyer:** the institution (college or university group), typically through a procurement process. The SaaS platform operator sells and operates the platform.
- **Tenant:** one institution. Tenants may have several campuses (one tenant, many campuses) — MASTER-PRD §1, DATABASE-DESIGN `campuses.tenant_id`.
- **Subscription billing** (the SaaS fee paid by the institution) is **separate** from **student fee collection** (money students pay to the institution). MASTER-PRD §9 and FEATURE-CATALOGUE "Finance" state this explicitly. These must be modelled as two different ledgers/domains.
- **Enterprise option:** a dedicated database or deployment tier is a _deployment option_, not a separate codebase (SYSTEM-ARCHITECTURE ADR-003).
- **Scalability expectations:** from a single pilot college to institutions with thousands of students and multi-campus deployments (MASTER-PRD §1, PERFORMANCE-OPERATIONS §3). No user-count target is given in a single authoritative number; the load-test scenarios are the closest thing to a target.

## 4. Institutional problem being solved

Colleges run admissions, student records, attendance, timetables, examinations, fees and communication in disconnected systems and spreadsheets. The result is duplicated data, slow reporting, weak audit trails, inconsistent student experience and manual fee reconciliation (MASTER-PRD §2).

## 5. Personas

The PRD defines ten personas (MASTER-PRD §5). The brief asked for a broader list; the additional roles are mapped to PRD personas or marked as **not in PRD**.

| Persona (PRD name)            | Mapping to brief's list                                                     | Primary needs (PRD)                                                                                                           |
| ----------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| SaaS platform operator        | Platform owner / super admin                                                | Provision tenants, subscriptions, support, platform health                                                                    |
| Institution owner / principal | Principal / director                                                        | Institutional overview, approvals, compliance, performance                                                                    |
| Registrar / admin             | Registrar, admission officer (admissions is inside this persona in the PRD) | Admissions, student records, enrolment, certificates, reports                                                                 |
| Department head               | Department head                                                             | Programme, faculty, timetable, departmental oversight                                                                         |
| Faculty                       | Faculty                                                                     | Teaching schedule, attendance, marks, assignments, progress                                                                   |
| Finance officer               | Finance administrator                                                       | Fee setup, invoices, collections, refunds, reconciliation                                                                     |
| Examination officer           | Examination controller                                                      | Exam schedules, eligibility, marks, moderation, publication                                                                   |
| Student                       | Student                                                                     | Profile, courses, timetable, attendance, fees, results, requests                                                              |
| Parent / guardian             | Parent / guardian                                                           | Authorised view of attendance, notices, fee information                                                                       |
| Auditor                       | —                                                                           | Read-only scoped evidence and audit records                                                                                   |
| —                             | Librarian, placement officer, hostel administrator, transport administrator | **Not a PRD persona.** Appear only in P1 modules (FEATURE-CATALOGUE "Optional campus modules"). Do not design for them in P0. |
| —                             | Institution-configured roles                                                | Covered by PRD §9: "one person may have multiple roles… permissions scoped to tenant and optionally campus/department".       |

Role model implication: a person can hold several roles; permissions are scoped (tenant, then optional campus, department, programme). This drives the membership-scope design in `04-MULTI_TENANCY_GOVERNANCE.md`.

## 6. Functional domain map

Domains mirror the bounded contexts in DOMAIN-MODULES.md and SYSTEM-ARCHITECTURE.md §4:

| Domain (module) | Owns                                                                          | Must not own                   |
| --------------- | ----------------------------------------------------------------------------- | ------------------------------ |
| Tenant          | Tenant lifecycle, domains, plans, entitlements, usage                         | Academic rules                 |
| Identity        | User identity, memberships, roles, sessions                                   | Domain approval logic          |
| Institution     | Campuses, departments, programmes, calendars, settings                        | Payment posting                |
| Admissions      | Enquiry, application, verification, eligibility, selection, offer, conversion | Academic results               |
| SIS             | Student master, guardians, enrolment history, status, transfer, graduation    | Credentials                    |
| Academics       | Curriculum, courses, offerings, registration, prerequisites, credits          | Attendance-correction approval |
| Attendance      | Sessions, records, corrections, aggregates, alerts                            | Timetable authoring            |
| Timetable       | Schedule versions, rooms, faculty and cohort clashes                          | Grading                        |
| Examination     | Exam registration, marks, moderation, grading, results, revaluation           | Payment gateway credentials    |
| Finance         | Fee policy, invoices, payments, allocation, refunds, ledger                   | SaaS subscription entitlement  |
| Documents       | File metadata, scanning, access policy, certificate lifecycle                 | Domain approval decisions      |
| Notification    | Templates, channel adapters, preferences, delivery                            | Authoritative business state   |
| Reporting       | Scoped read models, exports, scheduled reports                                | Write-side invariants          |

Cross-cutting capabilities (not domains): audit, outbox/eventing, idempotency, authorization, configuration/feature flags.

Optional P1 modules (LMS, library, hostel, transport, placements, grievance, inventory, alumni) and analytics/AI/integrations are outside the P0 domain set.

## 7. Dependency map

Dependencies stated or implied by the source documents. "Stated" = written explicitly; "implied" = follows from the data model or flows and must be validated with the domain owner.

| From                        | To                                                        | Type                                                                                                                         | Source                                                                                                    |
| --------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Admission conversion        | Student record + enrolment                                | Stated (transactional or recoverable saga, unique mapping)                                                                   | CORE §2, DATA-FLOW §3                                                                                     |
| Student identity            | Enrolment history                                         | Stated (identity and enrolment are separate)                                                                                 | CORE §3                                                                                                   |
| Course registration         | Active enrolment for the term                             | Stated                                                                                                                       | CORE §4                                                                                                   |
| Course registration         | Offering capacity, prerequisites, credit load             | Stated                                                                                                                       | CORE §4                                                                                                   |
| Attendance sessions         | Timetable context and active offering                     | Stated                                                                                                                       | CORE §5; FEATURE "Session creation from timetable"                                                        |
| Attendance sessions         | Timetable slots                                           | Stated (sessions created from timetable)                                                                                     | FEATURE-CATALOGUE Attendance                                                                              |
| Examination eligibility     | Attendance policy and registration                        | Implied (eligibility uses versioned policy; attendance threshold exists)                                                     | FEATURE "Eligibility checks based on versioned policy"; FEATURE "Attendance percentage, policy threshold" |
| Results                     | Marks + grading scheme version + immutable input snapshot | Stated                                                                                                                       | CORE §7                                                                                                   |
| Fee assignment / invoice    | Fee structure + student account                           | Stated (data model)                                                                                                          | DATABASE-DESIGN §3 Finance                                                                                |
| Payment success             | Allocation → journal posting → receipt                    | Stated                                                                                                                       | CORE §8, DATA-FLOW §5                                                                                     |
| Application fee (admission) | Finance                                                   | **Conflict-prone**: admission journey includes "fee confirmation where required"; Finance is built later (roadmap prompt 07) | MASTER-PRD §8 vs 09-execution roadmap                                                                     |
| Notifications               | Any domain event                                          | Stated (must not reverse business transactions)                                                                              | CORE §10                                                                                                  |
| Reporting                   | All domains (read-only)                                   | Stated                                                                                                                       | ARCH §5                                                                                                   |
| Every module                | Tenant context + authorisation                            | Stated                                                                                                                       | README principle 1                                                                                        |

Domain sequence (implied): Tenant → Identity → Institution → Admissions → SIS → Academics → Timetable → Attendance → Examination → Finance → Portals/Communication → Optional modules → Integrations/AI.

## 8. Key assumptions (recorded, not approved)

1. The initial deployment is on AWS (ECS Fargate, RDS PostgreSQL, S3). _Stated as proposed default; region and data residency not specified._
2. Authentication uses an external OIDC provider; the provider is **not selected** (ADR-004 says "a mature OIDC provider").
3. Indian institutions are the initial market (DPDP Act reference, UGC/AICTE/university context, ABC/APAAR/NAD integrations).
4. Pilot scale is "one or two institutions" (PRD §12 requires two independently provisioned test tenants); production scale figures are not defined.
5. Tenant volume and per-tenant size are unknown and drive the tenancy decision (see `04-MULTI_TENANCY_GOVERNANCE.md`).
6. The team profile in IMPLEMENTATION-ROADMAP is a planning assumption, not a confirmed staffing plan.
7. "Initial 99.9% availability" and "RPO ≤15 min / RTO ≤4 h" are **proposed** targets (labelled as such in PERFORMANCE-OPERATIONS and MASTER-PRD §10).

## 9. Documentation conflicts and gaps

Each item records both sources, the impact, a recommended resolution, and whether approval is needed. Items marked **Approval** change the product and must not be decided by engineering alone.

| ID   | Conflict or gap                                                                                                                                                                                                                               | Sources                                                                         | Impact                                                             | Recommendation                                                                                                                                                                                                       | Approval                              |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| C-01 | **Three different execution sequences.** (a) The 11-prompt roadmap in the brief (01–11). (b) IMPLEMENTATION-ROADMAP.md, Phases 0–9. (c) AI-CODING-AGENT-GUIDELINES "Recommended prompt sequence", 12 steps.                                   | Brief §14; 09-execution/*                                                       | Agents may follow the wrong order; planning dates diverge.         | Use the brief's 11-prompt sequence as the execution order (it is the approved sequence per the brief). Keep the phase names of IMPLEMENTATION-ROADMAP as descriptions. Retire the 12-step list or map it explicitly. | Approved 2026-12-23 (ADR-007)         |
| C-02 | **Attendance before timetable.** Brief puts attendance in prompt 05 and timetable in prompt 06, but attendance sessions are created from timetable slots.                                                                                     | Brief §14; FEATURE-CATALOGUE Attendance; CORE §5                                | Attendance cannot be built correctly before timetable slots exist. | Move timetable (slots, clash checks, publish) before attendance, or split attendance: build session records from manual ad-hoc sessions first, add timetable linkage in prompt 06.                                   | Approved 2026-12-23 (ADR-007)         |
| C-03 | **Admission fee needs Finance.** Admission journey includes fee confirmation; Finance is prompt 07.                                                                                                                                           | MASTER-PRD §8; brief §14                                                        | Admission cannot complete the fee step before Finance exists.      | Gate the application-fee step behind a feature flag, disabled until Finance is delivered. Do not mock payment.                                                                                                       | Approved 2026-12-23 as gate (ADR-008) |
| C-04 | **Dashboards in P0 but analytics late.** P0 item 11 includes dashboards; analytics is in prompt 10.                                                                                                                                           | MASTER-PRD §7 P0-11; FEATURE "Analytics"; brief §14                             | Role dashboards are part of pilot acceptance.                      | Build basic operational counts per module as each module lands; keep advanced analytics in prompt 10.                                                                                                                | Approval                              |
| C-05 | **"/docs" versus actual folder names.** AI guidelines say "Treat /docs as the source of truth"; the repository has numbered folders and no `docs/`.                                                                                           | 09-execution/AI-CODING-AGENT-GUIDELINES; TECHNOLOGY-STACK repo layout (`docs/`) | Agents may look in the wrong place.                                | Use this `docs/engineering/` set plus the numbered folders; update the prompt template path.                                                                                                                         | No                                    |
| C-06 | **Repository layout.** TECHNOLOGY-STACK lists `apps/`, `packages/`, `infrastructure/`, `docs/`, `tests/`, but also says "do not create empty scaffolding". Current repo has none of them.                                                     | TECHNOLOGY-STACK; README                                                        | Ambiguity over when to create folders.                             | Create each folder in the prompt that first needs it (see 03-SYSTEM_ARCHITECTURE §3).                                                                                                                                | No                                    |
| C-07 | **Microservice-ready vs. "no microservices".** README principle 8 says no microservices; `apps/ai-service` and `apps/worker` are separate deployables.                                                                                        | README; SYSTEM-ARCHITECTURE ADR-006; TECHNOLOGY-STACK                           | Could be read as contradiction.                                    | Worker is a separate _process_ of the same codebase (not a microservice). AI service is a separate deployable only when a prompt justifies it.                                                                       | No                                    |
| C-08 | **Dashboard latency vs. analytics.** NFR dashboard p95 <500 ms "with precomputed aggregates" vs. no read-model design.                                                                                                                        | MASTER-PRD §10; PERFORMANCE §2                                                  | Target has no mechanism yet.                                       | Define read-model tables in prompt 10; until then, bounded queries only.                                                                                                                                             | No                                    |
| G-01 | **No authoritative OIDC provider chosen.** PRD requires OIDC, MFA and password recovery.                                                                                                                                                      | ADR-004; MASTER-PRD P0-2; FEATURE "Identity"                                    | Blocks prompt 03.                                                  | Select provider in prompt 03 after evaluation (cost, India hosting, MFA, SCIM).                                                                                                                                      | **Approval**                          |
| G-02 | **AWS region and data residency not stated.**                                                                                                                                                                                                 | TECHNOLOGY-STACK; README "validate data residency"                              | Blocks production infrastructure and vendor contracts.             | Decide region and residency with pilot institution and legal.                                                                                                                                                        | **Approval**                          |
| G-03 | **No tenancy-model sign-off for enterprise isolation.** ADR-003 chooses shared DB by default; PRD requires "stronger isolation or dedicated deployment" for enterprise.                                                                       | ADR-003; MASTER-PRD §1                                                          | Affects prompt 02 schema.                                          | Accept shared-schema default now; define the dedicated-DB path as a deployment option in prompt 02 without building it.                                                                                              | **Approval**                          |
| G-04 | **Missing tables for requirements.** See `10-REQUIREMENT_TRACEABILITY_MATRIX.md` §4 (idempotency keys, sessions, membership scopes, support-access grants, certificates, concessions, moderation fields, DPDP consent/requests, legal holds). | DATABASE-DESIGN vs PRD/FEATURE/CORE                                             | Schema must be extended before the owning prompt.                  | Add in the owning prompt with migrations.                                                                                                                                                                            | No (except where policy-defined)      |
| G-05 | **Policy values not defined.** Attendance threshold, grading rules, rounding, fee late-penalty, refund rules, retention periods.                                                                                                              | CORE §5, §7; SECURITY §9                                                        | Cannot finalise acceptance tests.                                  | Obtain institution-approved examples (PRD §12, roadmap Phase 0).                                                                                                                                                     | **Approval**                          |
| G-06 | **Compliance applicability register missing.** DPDP commencement and rules not mapped to this product.                                                                                                                                        | SECURITY §9                                                                     | Launch blocker.                                                    | Legal review; maintain register.                                                                                                                                                                                     | **Approval**                          |

## 10. Unresolved requirements (not invented)

The following are named in the documents but have no detail, so no behaviour is assumed:

- Hostel, transport, library, placement, grievance, inventory and alumni rules (P1; only feature lists exist).
- LMS grading and learning analytics (P1).
- ABC / APAAR / NAD integration interfaces (SECURITY §9: "do not promise integration").
- Accreditation evidence format (FEATURE "Accreditation evidence exports").
- Notification channel policies and WhatsApp adapter (FEATURE "Communication").
- Certificate template and verification design (FEATURE "Certificate templates").

## 11. Documents read

All 17 repository documents were read in full: README.md; 01-product (MASTER-PRD, FEATURE-CATALOGUE); 02-architecture (SYSTEM-ARCHITECTURE, DOMAIN-MODULES, TECHNOLOGY-STACK); 03-data (DATABASE-DESIGN, SCHEMA-IMPLEMENTATION-NOTES); 04-domain-logic (CORE-BUSINESS-LOGIC); 05-api (API-CONTRACTS); 06-data-flows (DATA-FLOW-DIAGRAMS); 07-security-compliance (SECURITY-PRIVACY); 08-operations (PERFORMANCE-OPERATIONS); 09-execution (AI-CODING-AGENT-GUIDELINES, IMPLEMENTATION-ROADMAP); 10-quality (RELEASE-CHECKLIST, TESTING-AND-DEFINITION-OF-DONE); PACKAGE-MANIFEST.json.

## 12. Documentation authority applied

Per the brief's priority order: (1) explicit approved decisions — none found; no document records an approval, so this is noted as a gap; (2) domain specifications (CORE-BUSINESS-LOGIC, FEATURE-CATALOGUE) ; (3) architecture and database (SYSTEM-ARCHITECTURE, DATABASE-DESIGN); (4) PRD; (5) engineering recommendations in this governance set. Where a source conflicts, §9 records it and no requirement was silently changed.
