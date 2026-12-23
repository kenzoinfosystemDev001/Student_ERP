# AI Coding Agent Guidelines (Claude Code / Similar Tools)

## Mission

Use this repository documentation as the source of truth. Improve the existing codebase incrementally without rewriting working systems unnecessarily.

## Mandatory first action

Before editing:
1. Inspect repository structure and package manifests.
2. Read current architecture, schema and tests.
3. Identify actual framework versions and runtime constraints.
4. Inspect existing implementation and deployment configuration.
5. Report mismatches between repository and this blueprint.
6. Propose a scoped implementation plan and files to change.

Do not assume the repository matches the proposed stack.

## Working rules

- Do not invent environment variables, APIs or integrations.
- Do not silently replace libraries or frameworks.
- Do not delete existing features to simplify implementation.
- Do not bypass tenant authorization.
- Do not use localStorage as the source of truth for institutional records.
- Do not expose secrets or commit `.env` files.
- Do not hard-code tenant IDs, student IDs or institution rules.
- Do not make destructive migrations without explicit approval and backup plan.
- Do not mark incomplete or untested functionality as done.
- Do not use mock data in production paths.
- Do not catch and suppress errors without observable handling.
- Do not create duplicate abstractions without checking existing patterns.

## Implementation cycle

For each bounded task:
1. Read relevant docs.
2. Inspect current code.
3. Write acceptance criteria.
4. Plan changes.
5. Implement domain logic and constraints.
6. Implement API and UI.
7. Add unit, integration and tenant-isolation tests.
8. Run lint, typecheck, tests and build.
9. Review security, query performance and error states.
10. Update docs and report exact evidence.

## Required completion report

- Scope implemented.
- Files changed.
- Migrations added.
- API changes.
- Tests executed and results.
- Build result.
- Security and tenant-isolation checks.
- Known limitations.
- Manual UAT steps.
- Rollback considerations.

## Prompt template

```text
You are acting as a senior engineer working in this existing Student ERP repository.

Treat /docs as the product and architecture source of truth. First inspect the actual repository and report its current architecture, stack, database state, existing features, tests and deployment configuration. Do not assume the repository matches the blueprint.

Implement ONLY this scope:
[INSERT ONE BOUNDED MODULE OR TASK]

Before coding:
- Identify relevant requirements and acceptance criteria.
- Identify affected modules, schema, APIs and UI.
- Check tenant isolation and authorization implications.
- Propose a minimal implementation plan.

During implementation:
- Preserve existing working behavior.
- Keep business rules in domain/application services.
- Add database constraints and safe migrations.
- Use server-side persistence; never treat browser storage as authoritative.
- Add idempotency for retryable critical operations.
- Add tests, audit events and operational logging where required.
- Avoid N+1 queries and unbounded data access.
- Do not invent integrations or secrets.

Before declaring complete:
- Run lint, typecheck, unit, integration and relevant E2E tests.
- Run build.
- Run tenant-isolation tests.
- Review changed code for security, performance and regressions.
- Update documentation.
- Report exact commands and outcomes. Explicitly list anything not verified.
```

## Recommended prompt sequence

1. Repository audit and implementation gap analysis.
2. Foundation and tenancy.
3. Identity and authorization.
4. Institution configuration.
5. Admission and SIS.
6. Academic and attendance.
7. Timetable.
8. Examination and results.
9. Finance and payments.
10. Portals and communication.
11. Optional modules and integrations.
12. Production hardening.

Do not combine multiple high-risk domains into one agent task.
