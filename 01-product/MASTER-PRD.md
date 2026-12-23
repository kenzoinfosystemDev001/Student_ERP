# Master Product Requirements Document (PRD)

## 1. Product summary

Build a secure, configurable, multi-tenant SaaS Student ERP for colleges. The platform manages the student lifecycle from enquiry and admission through enrollment, academics, attendance, examinations, fees, graduation and alumni engagement. It also provides operational portals for administrators, faculty, finance teams, students and optionally parents.

The platform must support:
- A single college with multiple campuses.
- Multiple independent colleges on one SaaS platform.
- Enterprise customers requiring stronger isolation or dedicated deployment.
- Institution-specific academic calendars, grading, fee policies, workflows and branding.

## 2. Problem statement

Colleges commonly operate fragmented systems and spreadsheets for admissions, student records, attendance, timetables, examinations, fees and communication. This causes duplicate data, delayed reporting, weak auditability, inconsistent student experiences and expensive manual reconciliation.

## 3. Product goals

- Establish one reliable student and academic record across the institution.
- Reduce manual administrative work through controlled workflows and automation.
- Provide timely, role-appropriate information to students and staff.
- Protect institutional data with tenant isolation and least-privilege access.
- Support configurable academic and financial rules without customer-specific code forks.
- Provide dependable reporting, audit history and integrations.
- Operate as a scalable SaaS with measurable service levels.

## 4. Non-goals for initial release

- Replacing a full enterprise accounting/ERP suite.
- Building a complete video-conferencing platform.
- Autonomous AI decisions on admission, grading, discipline, finance or student eligibility.
- Guaranteeing government-system integration before API access and eligibility are confirmed.
- Implementing every optional campus module before core SIS and academic workflows are stable.

## 5. Users and personas

| Persona | Primary needs |
|---|---|
| SaaS platform operator | Provision tenants, subscriptions, support and platform health |
| Institution owner / principal | Institutional overview, approvals, compliance and performance |
| Registrar / admin | Admissions, student records, enrollment, certificates and reports |
| Department head | Programme, faculty, timetable and departmental oversight |
| Faculty | Teaching schedule, attendance, marks, assignments and student progress |
| Finance officer | Fee setup, invoices, collections, refunds and reconciliation |
| Examination officer | Exam schedules, eligibility, marks, moderation and result publication |
| Student | Profile, courses, timetable, attendance, fees, results and requests |
| Parent / guardian | Authorized view of attendance, notices and fee information |
| Auditor | Read-only, scoped access to evidence and audit records |

## 6. Product principles

- Configurable, not hard-coded: academic and fee rules are versioned configurations.
- API-first: web and mobile clients use the same documented business APIs.
- Secure by default: deny by default, least privilege, tenant isolation.
- Explainable: users can understand statuses, calculations and approval history.
- Accessible: target WCAG 2.2 AA.
- Resilient: retries, idempotency, backups and recovery are designed in.
- Progressive: deliver core lifecycle first, optional modules later.

## 7. Functional scope and priority

### P0 — Pilot / core ERP
1. Tenant provisioning and institution configuration.
2. Authentication, user management, role and permission administration.
3. Campus, department, programme, batch, academic year and term setup.
4. Admission enquiry, application, document collection, verification, offer and enrollment.
5. Student Information System (SIS), student profile, guardian and academic history.
6. Curriculum, course catalogue, course offering and course registration.
7. Faculty assignment and timetable.
8. Attendance sessions, records, correction workflow and reports.
9. Examination setup, registration, marks entry, grading and controlled result publication.
10. Fee structures, student fee assignment, invoices, payment integration, receipts and reconciliation.
11. Notifications, document management, dashboards and essential exports.
12. Audit logs, data import, backup and tenant isolation.

### P1 — Institutional operations
- LMS integration or lightweight LMS.
- Library circulation.
- Hostel and accommodation.
- Transport routes and passes.
- Student support, grievances and appointments.
- Placement and career services.
- Inventory and asset register.
- Alumni and events.
- Advanced analytics and accreditation evidence.

### P2 — Advanced / enterprise
- Native mobile applications.
- Advanced AI assistant and document extraction.
- Multi-campus consolidation and benchmarking.
- Dedicated database/deployment tier.
- Advanced integration marketplace.
- Research, grants and faculty workload extensions.

## 8. Core user journeys

### Admission to enrollment
Enquiry → application → document upload → eligibility review → verification → selection / merit → offer → acceptance → fee confirmation where required → student record creation → enrollment → credentials issued.

### Semester delivery
Academic configuration → course offering → student registration → faculty allocation → timetable publication → attendance capture → assessment → examination → result approval → publication → progression.

### Fee collection
Fee policy setup → fee assignment → invoice generation → payment initiation → verified gateway callback → receipt → ledger posting → reconciliation → reporting.

### Student self-service
Authenticate → view profile and current academic context → request service / view records → receive status updates → access approved documents.

## 9. Business requirements

- One person may have multiple roles, but permissions are scoped to tenant and optionally campus/department.
- A student may have historical enrollments and programme changes without losing prior records.
- Academic calendars and grading policies must be versioned and effective-dated.
- Fee concessions, scholarships and waivers require reason, authority and audit history.
- Published results must be versioned; corrections require formal re-publication workflow.
- Payment callbacks may be duplicated or arrive out of order; processing must be idempotent.
- Imports must stage, validate, preview and reconcile before commit.
- Institution administrators can configure workflows within platform safety limits.
- SaaS subscription billing is separate from student fee collection.

## 10. Non-functional requirements

| Area | Target / requirement |
|---|---|
| Availability | Initial target 99.9% monthly, excluding agreed maintenance |
| API latency | p95 <300 ms for common optimized reads under agreed load |
| Dashboard | p95 <500 ms with precomputed/optimized aggregates |
| Security | OWASP ASVS-aligned verification; no unresolved critical/high findings at launch |
| Tenant isolation | Zero unauthorized cross-tenant access |
| Accessibility | WCAG 2.2 AA target |
| Recovery | Proposed RPO ≤15 minutes and RTO ≤4 hours, subject to tested design |
| Observability | Structured logs, metrics, traces, alerts and correlation IDs |
| Data integrity | DB constraints, transactions, idempotency and reconciliation |
| Scalability | Horizontal API and worker scaling; tenant workload controls |

Targets must be measured and revised against pilot usage and budget.

## 11. Success metrics

- Admission application completion rate.
- Time from application to enrollment.
- Percentage of attendance submitted within policy window.
- Result processing time.
- Fee collection and reconciliation accuracy.
- Student and staff monthly active usage.
- Support tickets per 100 active users.
- API p95/p99 latency and error rate.
- Availability and recovery test success.
- Zero confirmed cross-tenant data exposures.

## 12. Acceptance criteria

The pilot is acceptable only when:
- Two test tenants are provisioned independently.
- Cross-tenant API, database, cache, file and job isolation tests pass.
- Full admission-to-enrollment journey passes UAT.
- Attendance corrections require authorized approval.
- Exam marks can be submitted, moderated, approved and published with audit history.
- Duplicate payment callbacks cannot double-post a transaction.
- Fee reconciliation matches gateway settlement test data.
- Imports produce row-level validation and reconciliation reports.
- Backups restore successfully in a documented exercise.
- Critical workflows have automated tests and operational dashboards.
