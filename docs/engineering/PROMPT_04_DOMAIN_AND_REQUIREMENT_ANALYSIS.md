# Prompt 04 — Domain and Requirement Analysis (Stage 2)

Status: design and database layer only. No API write endpoints exist yet. Those wait for staff login and route authorization (Prompt 03 Stages 3 to 5), which Prompt 04 depends on. This was decided with the owner, who asked to proceed with Prompt 04 on that basis.

## 1. Domains and boundaries

| Domain                     | Owns                                                                                          | Connects to                                                                        |
| -------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Admission                  | Sessions, programs (admission offerings), applicants, enquiries, applications, status history | Institution structure (campuses, departments), membership (counsellors, reviewers) |
| Student Information System | Student master record, student number, lifecycle, enrollments                                 | Admission, through the enrollment link only                                        |

Applicants and students are separate identities. An applicant is a person who applied to an institution. A student is the institution's record of an enrolled person. A student is created only by the enrollment step, and it links back to the applicant.

## 2. Assumptions

- Applicants are per institution. The same person applying to two institutions has two applicant records. No cross-institution identity exists.
- Applicant login is not built. Applicant identity is stored as data, with verification timestamps. The authentication method is an open decision (see `PROMPT_04_DEPENDENCY_AUDIT.md`).
- Academic structures beyond admission offerings (curriculum, courses, terms) belong to Prompt 05. Admission offerings reference departments and campuses that already exist.
- Money is stored in minor units (integer), with an ISO currency code.

## 3. Application lifecycle

Statuses and allowed transitions are reference data in the database (`admission_status_transitions`). The database rejects any other transition, and every transition is recorded automatically in `admission_status_history`.

```
DRAFT -> SUBMITTED -> PAYMENT_PENDING -> PAYMENT_CONFIRMED -> DOCUMENTS_PENDING
DOCUMENTS_PENDING -> UNDER_VERIFICATION -> DOCUMENTS_REJECTED | ELIGIBILITY_PENDING
ELIGIBILITY_PENDING -> ELIGIBLE | INELIGIBLE
ELIGIBLE -> UNDER_REVIEW -> SHORTLISTED | SELECTED | WAITLISTED | REJECTED
SELECTED -> OFFER_ISSUED -> OFFER_ACCEPTED | OFFER_DECLINED | EXPIRED
OFFER_ACCEPTED -> ADMISSION_CONFIRMED -> ENROLLED
```

Terminal statuses (no outgoing transition): OFFER_DECLINED, ENROLLED, REJECTED, WITHDRAWN, EXPIRED. Withdrawal is allowed from every status before offer acceptance. INELIGIBLE is not terminal: an authorised manual override may move it to ELIGIBLE (recorded in status history with the actor and reason).

Enforcement is in the database (migration 0004): `admission_status_transitions` lists the allowed moves, and a trigger rejects anything else. A status change to SUBMITTED needs at least one programme choice and an open session inside its application window, and sets `submitted_at`. A status change to ENROLLED needs an enrollment row for the application. Who may perform a transition is an API permission check (Prompt 03 Stages 4 to 5), not a database rule.

## 4. Student lifecycle

`ADMITTED -> ACTIVE`, `ACTIVE <-> ON_LEAVE`, `ACTIVE <-> SUSPENDED`, `ACTIVE -> TRANSFERRED | WITHDRAWN | GRADUATED`, `GRADUATED -> ALUMNI`. Transitions are reference data and are enforced by the database. History is recorded automatically. Academic history is never deleted by a status change.

## 5. Business rules

| Rule                      | Decision                                                                                                                                                                                                                     | Enforced by                                                                      |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Duplicate applications    | At most one open application per applicant per admission session. Rejected, withdrawn, expired and offer-declined applications do not block a new one. An ineligible application still blocks, because it can be overridden. | Partial unique index `uq_applications_one_open_per_session`                      |
| Multiple programs         | An application lists up to 10 programs in preference order. A program appears once per application.                                                                                                                          | Unique constraints on the choices table                                          |
| Reapplication             | Allowed for a new session, or in the same session after a rejected, withdrawn, expired or offer-declined application.                                                                                                        | Partial unique index above                                                       |
| Changes after submission  | Editing is allowed only in DRAFT. After submission, changes go through correction requests (application status DOCUMENTS_REJECTED or an explicit request), not direct edits.                                                 | Application layer, to be built                                                   |
| Application number        | Unique per institution. Generated from a per-session counter.                                                                                                                                                                | Unique constraint                                                                |
| Student number            | Unique per institution. Generated from a counter that is safe under concurrency.                                                                                                                                             | Unique constraint and counter function                                           |
| One student per applicant | A student is linked to at most one applicant. A second admission for the same person links to the existing student; it does not create a new one.                                                                            | Partial unique index on `students (tenant_id, applicant_id)`                     |
| Enrollment idempotency    | One enrollment per admission application. Repeated enrollment requests return the existing record.                                                                                                                           | Unique constraint on `student_enrollments (tenant_id, admission_application_id)` |
| Offer is not enrollment   | An offer creates no student record. Only the enrollment step creates one.                                                                                                                                                    | Separate status and separate table                                               |

## 6. Duplicate detection (Stage 11 preview)

Duplicates are never merged automatically on name similarity. Exact matches on student number, admission number, email or mobile are flagged. Possible matches are shown for manual review.

## 7. Database design

Tables added by migration `0004_admissions_and_sis.sql`:

Admission: `admission_sessions`, `admission_offerings` (a programme offered in one session at one campus and department), `applicants`, `admission_enquiries`, `admission_applications`, `application_program_choices` (ranked, up to 10), `admission_statuses` and `admission_status_transitions` (reference), `admission_status_history` (append-only).

SIS: `students`, `student_enrollments`, `student_statuses` and `student_status_transitions` (reference), `student_status_history` and `student_profile_history` (append-only).

Shared: `identifier_counters`, with `erp_private.next_identifier_value(scope)` for atomic, concurrency-safe numbering.

Tenant tables use the same row-level security pattern as migrations 0002 and 0003. The runtime role cannot change application identifiers, applicant links or history. It can update only status and `submitted_at` on applications.

Not yet built (later migrations): documents, eligibility rules and evaluations, merit lists, offers, payments, import jobs. Section 8 of the domain notes describes the enrollment transaction; the database checks it, but the API that runs it is Stage 10.

## 8. Enrollment transaction (Stage 10 preview)

Conversion of an application into a student runs in one database transaction. It creates the student, the enrollment and the status change together. If any step fails, all of it rolls back. The unique constraints above make a second attempt fail safely rather than create duplicates.

## 9. Open questions

1. Which admission sessions may overlap for the same program? Default: not allowed for the same program and campus. Needs institution confirmation.
2. Offer expiry period. Default: configurable per session; no default is assumed.
3. Whether a student may hold two enrollments in the same session (for example, two programs). Default: not allowed.
4. Retention periods for rejected applications and documents (DPDP and institution policy). Not decided.
5. Payment provider and whether application fees are required in P0 (ADR-008 approved fee gating, provider not chosen).
