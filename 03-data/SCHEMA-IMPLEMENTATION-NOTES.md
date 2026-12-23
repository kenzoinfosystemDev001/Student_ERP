# Schema Implementation Notes

This file translates the logical data design into implementation guidance. It is not a substitute for reviewing the generated migration against the actual Prisma version and PostgreSQL version.

## Recommended conventions

- Table names: plural snake_case.
- Columns: snake_case.
- Primary key: UUID.
- Tenant key: `tenant_id`.
- Created/updated: `created_at`, `updated_at` as `timestamptz`.
- Actor columns: `created_by`, `updated_by` where meaningful.
- Status: constrained enum or lookup/configuration where tenant-defined.
- Money: `numeric(14,2)` with currency code.
- Never store calculated balances as the sole source of truth.

## Illustrative PostgreSQL pattern

```sql
CREATE TABLE students (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  student_number text NOT NULL,
  first_name text NOT NULL,
  last_name text,
  status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_students_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_students_tenant_number UNIQUE (tenant_id, student_number)
);

CREATE TABLE student_enrollments (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  student_id uuid NOT NULL,
  programme_id uuid NOT NULL,
  start_date date NOT NULL,
  end_date date,
  status text NOT NULL,
  CONSTRAINT fk_enrollment_student_tenant
    FOREIGN KEY (tenant_id, student_id)
    REFERENCES students (tenant_id, id),
  CONSTRAINT ck_enrollment_dates
    CHECK (end_date IS NULL OR end_date >= start_date)
);
```

## RLS pattern (illustrative)

Set the tenant inside each transaction using a transaction-local setting, for example `SET LOCAL app.tenant_id = '<uuid>'`, after the server has authenticated and authorized membership. Policy should fail closed when context is missing.

```sql
ALTER TABLE students ENABLE ROW LEVEL SECURITY;
ALTER TABLE students FORCE ROW LEVEL SECURITY;

CREATE POLICY students_tenant_policy ON students
USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
```

Production implementation must safely handle missing/invalid setting and pooled connections. The application DB role must not bypass RLS. Separate migration/owner roles from runtime roles. Test with actual connection pooling and transaction boundaries.

## Migration policy

- Additive changes first.
- Backfill in bounded batches.
- Deploy code compatible with old and new schema.
- Switch reads/writes.
- Remove old columns only in later release.
- Avoid long locks on high-volume tables.
- Record migration duration and rollback/forward-fix plan.
