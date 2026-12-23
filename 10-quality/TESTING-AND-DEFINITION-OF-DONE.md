# Testing Strategy and Definition of Done

## 1. Testing pyramid

- Unit: domain rules, policy evaluation, calculations and validators.
- Integration: database constraints, repositories, queues and provider adapters.
- Contract: OpenAPI schemas and external provider contracts.
- E2E: complete role-based workflows.
- Security: tenant isolation, IDOR, auth, injection, upload and webhook cases.
- Performance: representative load and soak tests.
- Recovery: backup restore and service recovery.

Suggested tools: Vitest/Jest, Supertest, React Testing Library, Playwright, k6, OWASP ZAP, dependency/container scanners and Sentry.

## 2. Mandatory tenant isolation tests

For Tenant A and Tenant B:
- A cannot read, update or delete B's student.
- A cannot access B's invoice, payment or result.
- A cannot download B's document.
- A cannot access B's report/export job.
- A cannot infer B data through search or autocomplete.
- A's cache keys cannot return B data.
- A's queue job cannot process B's data under the wrong context.
- Connection pooling does not leak RLS tenant context.
- Cross-tenant foreign key references are rejected.

## 3. Domain test matrix

### Admissions
- Required documents missing.
- Invalid eligibility.
- Duplicate application.
- Merit tie and deterministic ordering.
- Duplicate acceptance request.
- Applicant conversion retry.

### Student / academics
- Duplicate student number.
- Programme transfer history.
- Course prerequisite failure.
- Capacity race under concurrent registration.
- Credit limit exceeded.
- Course drop after policy deadline.

### Attendance
- Unauthorized faculty.
- Duplicate student/session record.
- Session submission lock.
- Correction approve/reject.
- Cancelled session denominator policy.

### Examination
- Marks above maximum.
- Missing / absent / withheld cases.
- Rounding boundary cases.
- Grading scheme version change.
- Deterministic result repeat.
- Published result correction version.

### Finance
- Duplicate webhook.
- Invalid webhook signature.
- Out-of-order callback.
- Partial payment allocation.
- Refund failure.
- Reconciliation mismatch.
- Journal debit/credit imbalance rejection.

## 4. Definition of Done

A feature is complete only when:
- Requirements and acceptance criteria are satisfied.
- Tenant and role authorization are enforced server-side.
- Database constraints and migration are included.
- Audit events are implemented where required.
- Unit and integration tests pass.
- Relevant E2E tests pass.
- Error, loading and empty states exist.
- API documentation is updated.
- Performance impact has been reviewed.
- Logs and metrics are adequate.
- No secrets or sensitive data are exposed.
- Rollback / operational notes exist.
- Product owner or institutional representative accepts the workflow.

## 5. Pull request checklist

- [ ] Small, scoped change.
- [ ] No unrelated refactor.
- [ ] No secrets or PII in code/logs.
- [ ] Tenant scope verified.
- [ ] Authorization checked on server.
- [ ] Input validation and error mapping.
- [ ] Transaction / idempotency reviewed.
- [ ] Query plans / N+1 reviewed.
- [ ] Unit and integration tests.
- [ ] E2E tests updated if needed.
- [ ] Migration safe and reversible where possible.
- [ ] Documentation updated.
- [ ] Lint, typecheck, build pass.

## 6. Release checklist

- [ ] Staging deployed from release commit.
- [ ] Migrations tested on representative copy.
- [ ] Backup and restore readiness confirmed.
- [ ] Smoke and regression tests pass.
- [ ] Security scan reviewed.
- [ ] Monitoring and alerts active.
- [ ] Feature flags and rollback plan ready.
- [ ] Support and incident contacts ready.
- [ ] Institution UAT approval recorded.
- [ ] Release notes and known issues published.
