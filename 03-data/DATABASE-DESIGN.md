# Logical Database Design

## 1. Database principles

- PostgreSQL is the source of truth.
- UUID primary keys are used for distributed-safe identifiers.
- Tenant-owned tables include `tenant_id NOT NULL`.
- Use composite unique constraints and foreign keys to prevent cross-tenant references.
- Store timestamps in UTC (`timestamptz`); render using institution timezone.
- Use `numeric`, never floating-point, for money and exact grade calculations.
- Use soft deletion only where recovery or legal/audit needs justify it. Do not soft-delete financial ledger entries.
- Use append-only audit and ledger records.
- Add indexes based on query plans and measured workload.
- Use migrations; never modify production schema manually.

## 2. Entity relationship diagram

```mermaid
erDiagram
  TENANT ||--o{ CAMPUS : has
  TENANT ||--o{ USER_TENANT_MEMBERSHIP : grants
  USER_ACCOUNT ||--o{ USER_TENANT_MEMBERSHIP : belongs
  CAMPUS ||--o{ DEPARTMENT : contains
  DEPARTMENT ||--o{ PROGRAMME : offers
  PROGRAMME ||--o{ STUDENT_ENROLLMENT : enrolls
  STUDENT ||--o{ STUDENT_ENROLLMENT : has
  STUDENT ||--o{ STUDENT_GUARDIAN : linked
  STUDENT ||--o{ ADMISSION_APPLICATION : applies
  ACADEMIC_YEAR ||--o{ TERM : contains
  PROGRAMME ||--o{ CURRICULUM : defines
  CURRICULUM ||--o{ CURRICULUM_COURSE : includes
  COURSE ||--o{ CURRICULUM_COURSE : maps
  COURSE ||--o{ COURSE_OFFERING : offered
  COURSE_OFFERING ||--o{ COURSE_REGISTRATION : has
  STUDENT ||--o{ COURSE_REGISTRATION : registers
  COURSE_OFFERING ||--o{ ATTENDANCE_SESSION : schedules
  ATTENDANCE_SESSION ||--o{ ATTENDANCE_RECORD : records
  STUDENT ||--o{ ATTENDANCE_RECORD : receives
  EXAMINATION ||--o{ EXAM_MARK : contains
  STUDENT ||--o{ EXAM_MARK : receives
  STUDENT ||--o{ FEE_ACCOUNT : has
  FEE_ACCOUNT ||--o{ INVOICE : billed
  INVOICE ||--o{ PAYMENT_ALLOCATION : allocated
  PAYMENT ||--o{ PAYMENT_ALLOCATION : funds
  TENANT ||--o{ AUDIT_EVENT : records
```

## 3. Core table catalogue

### Platform and tenancy
- `tenants`: id, slug, legal_name, status, timezone, locale, created_at.
- `tenant_domains`: id, tenant_id, hostname, verification_status.
- `tenant_subscriptions`: id, tenant_id, plan_id, status, period_start, period_end.
- `subscription_plans`: id, code, name, entitlements_json, limits_json.
- `user_accounts`: id, identity_provider_subject, email, display_name, status.
- `user_tenant_memberships`: id, tenant_id, user_id, status, default_campus_id.
- `roles`: id, tenant_id nullable for platform roles, code, name.
- `permissions`: id, code, description.
- `role_permissions`: role_id, permission_id.
- `membership_roles`: membership_id, role_id.
- `audit_events`: id, tenant_id, actor_user_id, action, resource_type, resource_id, occurred_at, correlation_id, metadata_json.

### Institution structure
- `campuses`: id, tenant_id, code, name, status.
- `departments`: id, tenant_id, campus_id, code, name, status.
- `programmes`: id, tenant_id, department_id, code, name, level, duration_terms, status.
- `academic_years`: id, tenant_id, code, starts_on, ends_on, status.
- `terms`: id, tenant_id, academic_year_id, code, starts_on, ends_on, status.
- `sections`: id, tenant_id, programme_id, term_id, code, capacity.

### Admissions and students
- `applicants`: id, tenant_id, applicant_number, name fields, email, phone, status.
- `admission_applications`: id, tenant_id, applicant_id, programme_id, intake_id, status, submitted_at, decision_at.
- `application_documents`: id, tenant_id, application_id, document_type, object_key, verification_status.
- `admission_decisions`: id, tenant_id, application_id, decision, reason_code, decided_by, decided_at.
- `students`: id, tenant_id, student_number, person fields, status, created_at.
- `student_guardians`: id, tenant_id, student_id, name, relationship, contact, access_status.
- `student_enrollments`: id, tenant_id, student_id, programme_id, campus_id, academic_year_id, start_date, end_date, status.
- `student_status_history`: id, tenant_id, student_id, from_status, to_status, reason, actor_id, created_at.

### Academics
- `courses`: id, tenant_id, code, title, credits, course_type, status.
- `curricula`: id, tenant_id, programme_id, version, effective_from, effective_to, status.
- `curriculum_courses`: id, tenant_id, curriculum_id, course_id, term_number, required, prerequisite_rule_id.
- `course_offerings`: id, tenant_id, course_id, term_id, section_id, capacity, status.
- `course_registrations`: id, tenant_id, offering_id, student_id, status, registered_at.
- `faculty_profiles`: id, tenant_id, employee_number, user_id, department_id, status.
- `faculty_assignments`: id, tenant_id, offering_id, faculty_id, assignment_type.

### Attendance and timetable
- `rooms`: id, tenant_id, campus_id, code, capacity, room_type.
- `timetable_versions`: id, tenant_id, term_id, version, status, published_at.
- `timetable_slots`: id, tenant_id, timetable_version_id, offering_id, room_id, faculty_id, starts_at, ends_at, recurrence_rule.
- `attendance_sessions`: id, tenant_id, offering_id, starts_at, ends_at, status, submitted_at.
- `attendance_records`: id, tenant_id, session_id, student_id, attendance_status, marked_by, marked_at, correction_version.
- `attendance_corrections`: id, tenant_id, attendance_record_id, requested_status, reason, status, requested_by, reviewed_by.

### Examinations and results
- `examinations`: id, tenant_id, term_id, code, name, exam_type, status.
- `exam_components`: id, tenant_id, examination_id, course_id, max_marks, weightage.
- `exam_registrations`: id, tenant_id, examination_id, student_id, eligibility_status.
- `exam_marks`: id, tenant_id, examination_id, component_id, student_id, marks, status, entered_by, approved_by.
- `grading_schemes`: id, tenant_id, code, version, effective_from, rules_json.
- `result_runs`: id, tenant_id, examination_id, input_snapshot_hash, grading_scheme_version, status, started_at, completed_at.
- `student_results`: id, tenant_id, result_run_id, student_id, total, grade, credits_earned, publication_status.
- `result_publications`: id, tenant_id, result_run_id, published_by, published_at, publication_version.
- `revaluation_requests`: id, tenant_id, student_id, result_id, reason, status, outcome.

### Finance
- `fee_heads`: id, tenant_id, code, name, accounting_code.
- `fee_structures`: id, tenant_id, programme_id, academic_year_id, version, status.
- `fee_structure_items`: id, tenant_id, fee_structure_id, fee_head_id, amount numeric(14,2), due_rule.
- `fee_accounts`: id, tenant_id, student_id, currency, status.
- `invoices`: id, tenant_id, fee_account_id, invoice_number, total numeric(14,2), due_date, status.
- `invoice_lines`: id, tenant_id, invoice_id, fee_head_id, amount numeric(14,2).
- `payments`: id, tenant_id, provider, provider_reference, idempotency_key, amount numeric(14,2), currency, status, received_at.
- `payment_allocations`: id, tenant_id, payment_id, invoice_id, amount numeric(14,2).
- `refunds`: id, tenant_id, payment_id, amount numeric(14,2), status, provider_reference.
- `ledger_accounts`: id, tenant_id, code, name, account_type.
- `journal_entries`: id, tenant_id, entry_number, source_type, source_id, status, posted_at.
- `journal_lines`: id, tenant_id, journal_entry_id, ledger_account_id, debit numeric(14,2), credit numeric(14,2).

### Shared infrastructure
- `documents`: id, tenant_id, owner_type, owner_id, object_key, mime_type, size_bytes, checksum, scan_status, classification.
- `notification_messages`: id, tenant_id, channel, recipient_ref, template_code, status, provider_message_id.
- `outbox_events`: id, tenant_id, event_type, aggregate_id, payload_json, occurred_at, published_at, attempts.
- `processed_events`: consumer_name, event_id, processed_at.
- `import_jobs`: id, tenant_id, source_name, status, row_count, error_count, created_by.
- `import_rows`: id, tenant_id, import_job_id, row_number, raw_json, normalized_json, validation_status, errors_json.
- `report_jobs`: id, tenant_id, report_type, filters_json, status, object_key, expires_at.

## 4. Essential constraints

- Unique `(tenant_id, student_number)`.
- Unique `(tenant_id, campus_id, department_code)` as appropriate.
- Unique `(tenant_id, course_id, term_id, section_id)` for course offering where domain permits.
- Unique `(tenant_id, offering_id, student_id)` for active registration.
- Unique `(tenant_id, session_id, student_id)` for attendance record.
- Unique `(tenant_id, provider, provider_reference)` for payment callback deduplication.
- Unique `(tenant_id, invoice_number)`.
- Composite foreign keys `(tenant_id, referenced_id)` to ensure tenant match.
- Check constraints: non-negative money, marks within permitted bounds, valid date ranges, debit/credit non-negative.
- Journal posting must balance per currency and transaction.

## 5. Tenant-safe relationship pattern

For tenant-owned parent and child tables:
1. Parent has `UNIQUE (tenant_id, id)`.
2. Child stores `tenant_id`.
3. Child references parent using `FOREIGN KEY (tenant_id, parent_id) REFERENCES parent(tenant_id, id)`.
4. Apply RLS to both tables.
5. Test with pooled connections and transaction-local tenant context.

## 6. Index strategy

Start with:
- `(tenant_id, status)` for common tenant-scoped lists.
- `(tenant_id, created_at DESC)` for recent activity.
- `(tenant_id, student_number)` unique.
- `(tenant_id, student_id, term_id)` for academic history.
- `(tenant_id, offering_id, starts_at)` for attendance.
- `(tenant_id, student_id, occurred_at DESC)` for timeline records.
- `(tenant_id, invoice_id, status)` for finance.
- Partial indexes for active rows where justified.
- GIN indexes only for demonstrated JSONB / full-text query needs.

Use `EXPLAIN (ANALYZE, BUFFERS)` on representative queries before adding speculative indexes.

## 7. Prisma and SQL

Prisma can model most relations and constraints. Use reviewed SQL migrations for:
- PostgreSQL RLS policies.
- Composite constraints not represented cleanly in Prisma.
- Partial indexes.
- Triggers only when a database invariant cannot be safely expressed elsewhere.

Never rely on ORM middleware alone for tenant security.

## 8. Data retention

Define retention by data class and legal/contractual purpose. Support legal holds, controlled deletion/anonymization, retention jobs and evidence. Do not delete financial or academic records merely because a user account is deactivated. Obtain institution and legal approval for policy.
