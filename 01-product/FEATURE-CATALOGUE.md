# Feature Catalogue and Module Requirements

## Platform and tenant administration
- Tenant creation, suspension, reactivation and archival.
- Tenant subscription, plan entitlements, usage metering and limits.
- Institution profile, branding, timezone, locale, currency and academic settings.
- Campus, department, faculty, programme, specialization, batch and section.
- Tenant-specific domain / subdomain mapping.
- Platform support access with approval, expiry and audit trail.

## Identity and access
- OIDC login, MFA, password recovery and session management.
- User invitations, activation, deactivation and role assignment.
- RBAC permissions plus contextual ABAC policies.
- Campus / department / programme scope.
- Login history, session revocation and security events.

## Admissions
- Enquiries, lead source, follow-up and conversion.
- Configurable application forms and required documents.
- Application fee integration where applicable.
- Eligibility rules and document verification.
- Merit list, selection, waitlist, seat allocation and offer.
- Acceptance, enrollment and applicant-to-student conversion.
- Duplicate detection and bulk import.

## Student Information System
- Student identity, contact and guardian records.
- Student number generation with uniqueness constraints.
- Enrollment and programme history.
- Status: applicant, active, leave, suspended, graduated, withdrawn, alumni.
- Student document vault and verification status.
- Emergency contact and institution-defined custom fields.
- Transfer, promotion, withdrawal and graduation workflows.

## Academics
- Academic year, term, semester and calendar.
- Programme, curriculum, course, credit and prerequisite.
- Course offering, section, capacity and registration.
- Add/drop, withdrawal, substitution and equivalence.
- Faculty assignment and workload.
- Academic progression and credit accumulation.

## Attendance
- Session creation from timetable or authorized ad-hoc session.
- Attendance marking: present, absent, late, excused, institution-defined.
- Bulk attendance and controlled offline capture.
- Submission lock, correction request and approval.
- Attendance percentage, policy threshold and alerts.
- Audit of original and corrected values.

## Timetable
- Room, lab, resource and faculty availability.
- Scheduling constraints and clash detection.
- Draft, validated, published and superseded versions.
- Student/faculty calendar views.
- Change notifications and conflict resolution.

## Examinations and results
- Exam types, schedules, venues and registrations.
- Eligibility checks based on versioned policy.
- Hall ticket generation.
- Marks entry, import, moderation and approval.
- Grading scales, components, weightage and rounding rules.
- Result calculation runs with immutable input snapshots.
- Result approval, publication, correction, revaluation and transcript.
- Result visibility policy and publication notifications.

## Finance
- Fee heads, structures, schedules and effective dates.
- Student-specific assignments, concessions and scholarships.
- Invoice, installment, due date, late fee and waiver.
- Payment orders, provider callbacks, receipts and refunds.
- Double-entry ledger, reconciliation and financial reports.
- Separation of student fee accounting from SaaS subscription billing.

## Communication and documents
- Email, SMS, push and optional WhatsApp adapters.
- Templates, audience rules, preferences and delivery status.
- Private document storage, metadata, antivirus scanning and signed URLs.
- Certificate templates, issuance, revocation and verification.
- Bulk communication with approval and rate limits.

## Optional campus modules
- LMS: course materials, assignments, submissions, grading and learning analytics.
- Library: catalogue, copy/item, circulation, reservations, fines and inventory.
- Hostel: buildings, rooms, allocations, occupancy, maintenance and billing integration.
- Transport: routes, stops, vehicles, permits, passes and safety records.
- Placement: employers, drives, eligibility, applications, interview stages and offers.
- Grievance: case intake, category, assignment, SLA, escalation and resolution.
- Inventory: items, locations, stock movements, procurement and asset lifecycle.
- Alumni: graduate profiles, engagement, events and donations where lawful.

## Analytics
- Role-specific operational dashboards.
- Admission funnel, enrollment and retention.
- Attendance and academic performance.
- Fee collection and outstanding dues.
- Department / programme / cohort comparisons.
- Accreditation evidence exports with traceable source records.
- Report access is permission- and tenant-scoped.
