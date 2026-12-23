# Domain Module Specifications

## Tenant
Responsibilities: tenant lifecycle, tenant domains, plans, entitlements, usage and tenant context.
Commands: create tenant, activate, suspend, change plan, provision admin.
Invariants: unique tenant slug/domain; suspended tenants cannot perform normal operations; support access is audited.

## Identity and access
Responsibilities: identity mapping, memberships, roles, permissions and sessions.
Invariants: identity provider subject is unique; role assignment is tenant-scoped; permission checks are server-side.

## Institution
Responsibilities: campuses, departments, programmes, academic calendars and configurable institutional settings.
Invariants: codes unique in agreed scope; academic dates valid; configuration changes versioned when they affect historical calculations.

## Admissions
Responsibilities: enquiry, application, document verification, eligibility, selection, offer and conversion.
Invariants: valid state transitions; decisions record policy version and actor; conversion is idempotent.

## SIS
Responsibilities: student master, guardians, enrollment, status history, transfer and graduation.
Invariants: student number unique per tenant; enrollment history preserved; guardian access is explicit and revocable.

## Academics
Responsibilities: course catalogue, curriculum, offering, registration, prerequisites and credits.
Invariants: course registration unique; offering capacity protected against race; curriculum version retained.

## Attendance
Responsibilities: sessions, records, corrections, aggregates and alerts.
Invariants: one effective record per student/session; correction approval required; policy version controls percentage calculation.

## Timetable
Responsibilities: schedule versions, rooms, faculty and cohort collision checks.
Invariants: publish only valid schedule; all changes versioned.

## Examination
Responsibilities: exam registration, marks, moderation, grading, results and revaluation.
Invariants: marks within bounds; calculation deterministic; publication version immutable.

## Finance
Responsibilities: fee policies, invoices, payments, allocation, refunds and ledger.
Invariants: no duplicate provider transaction; posted journals balance; posted entries immutable.

## Documents
Responsibilities: upload, metadata, scanning, access and certificate lifecycle.
Invariants: file access authorized; quarantined files unavailable; object key opaque.

## Notification
Responsibilities: templates, channel adapters, preferences and delivery.
Invariants: retries idempotent; delivery failure does not reverse business transaction.

## Reporting
Responsibilities: scoped read models, exports and scheduled reports.
Invariants: same tenant/permission policy as source data; large reports asynchronous; exports expire.
