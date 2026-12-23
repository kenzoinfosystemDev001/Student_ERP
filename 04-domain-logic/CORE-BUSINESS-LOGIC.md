# Core Business Logic and Invariants

## 1. General rule

Business rules must be implemented in domain/application services and enforced by database constraints where possible. UI validation is a convenience, not a security or integrity boundary.

Every command should:
1. Authenticate actor.
2. Resolve tenant membership and scope.
3. Authorize action and resource.
4. Validate domain preconditions.
5. Execute in a transaction where consistency requires it.
6. Persist state change and audit/outbox event atomically.
7. Return a stable result or job identifier.

## 2. Admission lifecycle

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Submitted
  Submitted --> UnderReview
  UnderReview --> DocumentsPending
  DocumentsPending --> UnderReview
  UnderReview --> Eligible
  UnderReview --> Rejected
  Eligible --> Selected
  Eligible --> Waitlisted
  Selected --> OfferIssued
  Waitlisted --> OfferIssued
  OfferIssued --> Accepted
  OfferIssued --> Declined
  Accepted --> EnrollmentPending
  EnrollmentPending --> Enrolled
  Enrolled --> [*]
```

Rules:
- An application cannot be submitted without required fields and documents.
- Eligibility rules are versioned by intake/programme.
- A decision records actor, timestamp, reason and policy version.
- Merit generation stores input criteria and deterministic ordering.
- Offer acceptance is idempotent.
- Applicant-to-student conversion is one transaction or a recoverable saga with unique mapping.
- Never create duplicate student profiles for the same accepted application.

## 3. Student lifecycle

Statuses: `applicant`, `active`, `leave`, `suspended`, `withdrawn`, `graduated`, `alumni`.

Rules:
- Status transitions are controlled by a transition policy.
- Every transition requires actor, reason and timestamp.
- Programme transfer creates a new enrollment/history record; it does not rewrite the old programme.
- Promotion checks academic policy and outstanding holds.
- Graduation checks programme requirements, credits, mandatory components and approved exceptions.
- Student identity and enrollment are separate concepts.

## 4. Course registration

Preconditions:
- Student has active enrollment for the relevant term.
- Offering belongs to the same tenant and valid term.
- Offering is open and capacity remains.
- Prerequisites and co-requisites are satisfied.
- No duplicate active registration.
- No timetable conflict if policy requires conflict prevention.
- Credit load is within permitted range or approved override exists.

Use transaction-safe capacity allocation. A read-then-write capacity check without locking can over-enroll under concurrency. Use row locking or a conditional atomic update and unique constraints.

## 5. Attendance

- Session must belong to an active offering and valid timetable context.
- Only assigned faculty or authorized staff can mark attendance.
- One record per student per session.
- Submission locks the session according to institution policy.
- Corrections create a request; they do not silently overwrite submitted values.
- Approval stores before/after values, reason and reviewer.
- Attendance percentage uses institution-configured inclusion rules for excused/late statuses.
- Define denominator rules explicitly: cancelled sessions, holidays and approved exemptions must not accidentally lower attendance.

Example:
`attendance_percentage = included_present_units / eligible_total_units * 100`
The policy defines which statuses contribute to numerator and denominator.

## 6. Timetable

- A slot has valid start/end and timezone context.
- Faculty, room and cohort collisions are checked.
- Capacity is validated against expected attendance.
- Draft schedules may contain unresolved conflicts; publish cannot.
- Published timetable is versioned; changes create a new version and notification event.
- Recurrence expansion must account for holidays and daylight-saving rules where relevant.

## 7. Examination and grading

- Eligibility is calculated using a versioned policy snapshot.
- Marks are validated against component maximum and permitted precision.
- Marks submission locks editing unless returned for correction by authorized reviewer.
- Moderation changes preserve original value, adjusted value, reason and approver.
- Grading scheme is versioned and attached to result run.
- Result calculation is deterministic for a fixed input snapshot and rule version.
- Published results are immutable; corrections create a new publication version.
- Revaluation has a separate workflow and audit trail.

Result calculation must define:
- Component weightage.
- Missing / absent / withheld treatment.
- Rounding method and precision.
- Minimum passing rules.
- Grade boundaries.
- Credit award rules.
- Backlog / supplementary rules.
- GPA / CGPA calculation and exclusions.
- Tie-breaking and exception handling.

Do not hard-code one university's grading model. Implement configurable, versioned policy definitions and test against institution-approved examples.

## 8. Finance and payments

### Payment state machine
`created → pending → succeeded | failed | cancelled | expired`
Refund lifecycle is separate: `requested → approved → processing → succeeded | failed`.

Rules:
- Never trust browser redirect as proof of payment.
- Verify webhook signature and provider account.
- Deduplicate provider event and payment reference.
- Handle repeated and out-of-order callbacks.
- Store provider raw event securely with restricted access and retention.
- Payment success, allocation, receipt and journal posting must be transactionally consistent or recoverable through an idempotent workflow.
- Do not mark invoice paid until successful allocation is confirmed.
- Refund approval and provider execution are separate actions.
- Reconciliation compares internal records with provider settlement data.

### Double-entry invariant
For each posted journal entry and currency:
`SUM(debit) = SUM(credit)`.
Posted entries are immutable. Corrections use reversing and replacement entries.

## 9. Documents

- Allowlist file types and enforce size limits.
- Verify file signature, not only extension or client MIME.
- Quarantine uploads until malware scan passes.
- Use opaque object keys; do not expose bucket paths.
- Issue short-lived signed URLs after authorization.
- Record checksum and uploader.
- Restrict access by document classification and owner relationship.
- OCR output is untrusted and must be reviewed before authoritative use.

## 10. Notifications

- Domain event triggers notification request.
- Apply tenant template, channel policy and user preferences.
- Enqueue with idempotency key.
- Retry transient failures with exponential backoff and jitter.
- Dead-letter after bounded attempts.
- Store delivery status and provider reference.
- Never make a critical business transaction depend on notification delivery.

## 11. Imports and exports

Import pipeline: upload → quarantine → parse → map → validate → duplicate detection → preview → authorized commit → reconciliation report.

- Every row has stable row number and validation outcome.
- Invalid rows do not silently disappear.
- Large imports are asynchronous.
- Re-running a job must not duplicate committed records.
- Export queries must be tenant- and permission-scoped.
- Download links expire and are audited.

## 12. AI guardrails

Permitted initial uses:
- OCR / extraction suggestions.
- Search over authorized institutional documents.
- Drafting notices and summaries.
- Natural-language analytics over approved aggregate datasets.

Prohibited without explicit governance:
- Autonomous admission rejection.
- Autonomous grading or result changes.
- Autonomous disciplinary decisions.
- Unreviewed financial adjustments.
- Cross-tenant retrieval.
- Exposing personally identifiable student data to an unapproved model/provider.

AI output must identify uncertainty, preserve source references where possible and require human approval for consequential actions.
