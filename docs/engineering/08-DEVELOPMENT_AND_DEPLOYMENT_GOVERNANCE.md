# 08 — Development and Deployment Governance

**Date:** 2026-12-23 · **Status:** Required practices; **none are implemented yet** (no CI, no IaC, no Docker in repository). · **Derived from:** PACKAGE/README; TECHNOLOGY-STACK; SYSTEM-ARCHITECTURE §3; SCHEMA "Migration policy"; IMPLEMENTATION-ROADMAP "Release strategy"; RELEASE-CHECKLIST; TESTING §6; PERFORMANCE §8–9.

---

## 1. Environments

| Environment         | Purpose                                     | Data                                                                               | Credentials                        | Who can deploy                                       |
| ------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------- | ---------------------------------------------------- |
| Local               | Development                                 | Seed data, synthetic only                                                          | Local-only, git-ignored            | Developer                                            |
| Automated test (CI) | Every pull request                          | Ephemeral synthetic data; created and destroyed per run                            | CI-only, sandbox providers         | CI pipeline                                          |
| Staging             | Release rehearsal, UAT, migration rehearsal | Production-like structure; **masked or synthetic**; never a raw copy of production | Staging-only, separate AWS account | Release pipeline on approval                         |
| Production          | Live institutions                           | Real institutional data                                                            | Production-only, Secrets Manager   | Release pipeline on approval; break-glass documented |

Separation rules:

1. Each environment has its own database, object-storage bucket, queue, secrets path and provider account (sandbox for non-production).
2. A non-production process never holds production credentials. Enforced by IAM and secret paths.
3. No developer has standing production database access. Access is through an approved, time-limited, audited path (`04` §12).
4. Destructive database commands require an explicit environment check. A command that drops or truncates must refuse to run unless the target name matches an allow-list.
5. Migrations are never run by hand against production. They run through the release pipeline.

## 2. Local development

Source: no local setup is documented. Required by the first implementation prompt (02):

- Docker Compose for PostgreSQL and Redis (recommendation; `infrastructure/docker`).
- A single command to start dependencies, apply migrations and seed synthetic data.
- Node version pinned (`.nvmrc` or `engines`).
- Lockfile committed.
- No real provider credentials. Use sandbox keys in the developer's own secret store, or local fakes that are labelled as fakes and never used to claim an integration works (`05` §9).

## 3. Configuration

- Typed environment validation at startup (`05` §13). Errors name the variable, never the value.
- `.env.example` committed, with placeholders. `.env` and any file containing real values are git-ignored.
- **Repository gap (resolved):** `.gitignore` was missing (S-01 in `02`). It was created first in Prompt 02 and is committed in `2adf99c`.
- Configuration that differs by environment is data, not code branches.

## 4. Secrets

- Stored in AWS Secrets Manager in staging and production; scoped per environment and per service.
- Rotation: procedure and frequency **not defined**. Must be defined before production (PERF §7 alerts on secret expiry).
- Scanning: repository secret scan on every PR; container image scan on every build.
- Incidents: a leaked secret is rotated first, then investigated (`06` §11).
- Never place secret values in documentation, tickets, chat, logs or test output. Reports cite a secret by name only.

## 5. Continuous integration

Required pipeline for every pull request (no workflow file exists yet; this is the specification):

| Stage                    | Command category                                                               | Blocks merge              |
| ------------------------ | ------------------------------------------------------------------------------ | ------------------------- |
| Install                  | Locked install                                                                 | Yes                       |
| Format and lint          | Formatter check, ESLint                                                        | Yes                       |
| Type check               | `tsc --noEmit` for each package                                                | Yes                       |
| Module boundary check    | Dependency-cruiser or equivalent (`03` §8)                                     | Yes                       |
| Unit tests               | Vitest or Jest                                                                 | Yes                       |
| Database migration check | Apply migrations to an empty PostgreSQL; run RLS and constraint tests          | Yes                       |
| Integration tests        | Real PostgreSQL and Redis containers                                           | Yes                       |
| Tenant isolation suite   | `04` §13                                                                       | Yes                       |
| Contract tests           | OpenAPI drift check and adapter contracts                                      | Yes                       |
| E2E tests                | Playwright, critical journeys only per PR; full suite nightly (recommendation) | Yes for critical journeys |
| Security scans           | Dependency, secret, static analysis                                            | High or critical blocks   |
| Build                    | Production build of each app                                                   | Yes                       |
| Artefact                 | Container image with immutable tag (commit SHA)                                | Yes                       |

Failing tests are never skipped to pass a build. Skips require a tracked issue (`05` §9).

## 6. Migration safety

Source: SCHEMA "Migration policy"; TESTING §6; RELEASE-CHECKLIST.

1. Migrations are versioned, reviewed and immutable once merged.
2. **Expand and contract.** Add columns and tables first. Backfill in bounded batches. Deploy code that works with old and new schema. Switch reads and writes. Remove old columns in a later release.
3. **Long locks** are avoided on high-volume tables: use concurrent index builds, avoid default-with-rewrite on large tables, and set `lock_timeout` for DDL (recommendation).
4. **Destructive migrations** (drop column, drop table, type narrowing, data deletion) require explicit approval and a tested backup and recovery plan (AI-GUIDELINES; ROADMAP).
5. Each migration has its duration recorded in staging and a forward-fix or rollback note (SCHEMA).
6. Migrations are rehearsed on a production-like copy in staging before production (RELEASE-CHECKLIST "Test migrations against staging copy"). The copy is masked or synthetic.
7. Financial and result tables: changes require domain sign-off (`05` §15).
8. RLS and grants are part of migrations, and tests run after them (ISO-06).

## 7. Release process

Source: RELEASE-CHECKLIST; TESTING §6; ROADMAP "Release strategy".

**Before deployment**

- Approved release commit and change log.
- No open critical or high vulnerabilities, or an approved exception.
- Database backup or restore point confirmed.
- Migrations tested on staging copy.
- Secrets and environment configuration verified.
- Provider credentials and webhook URLs confirmed for the environment.
- Feature flags and tenant entitlements confirmed.
- Rollback or forward-fix plan written.

**Deployment order**

1. Backward-compatible migrations.
2. API and worker versions.
3. Web application.
4. Health and readiness checks.
5. Smoke tests.
6. Queue consumers and scheduled jobs verified.
7. Tenant-scoped login and core workflows verified.

**After deployment**

- Latency, errors, database and queue monitored.
- Payment webhook processing verified.
- Notification delivery verified.
- Audit events verified.
- Dashboards checked. Institution informed of release status.

**Feature flags.** Every new module or risky change ships behind a flag, default off, enabled per pilot tenant first (ROADMAP "Release strategy").

**Canary or rolling.** Source says "where supported". Recommendation: ECS rolling deployment with health gate; canary for API when traffic justifies it.

## 8. Rollback

Triggers (RELEASE-CHECKLIST "Rollback triggers"):

- Cross-tenant data exposure.
- Financial posting corruption or duplicate posting.
- Published result integrity issue.
- Sustained severe availability or error-rate degradation.
- Migration incompatibility or data loss.

Rules:

- Rollback preserves data integrity. Some database changes are **forward-fix only**; the plan must say which.
- Application rollback is possible only if the schema remained compatible (expand-and-contract, §6).
- A cross-tenant exposure triggers immediate feature disablement and incident response (`06` §12), before any rollback decision.
- Published results and posted journals are never edited to "roll back". Corrections are new versions or reversing entries (CORE §7, §8).

## 9. Monitoring and alerting

From PERFORMANCE §7: alert list defined there. Ownership and routing are not defined in source. Required before pilot:

- Dashboards for: API latency and errors; database connections and saturation; queue age and depth; payment processing outcomes; webhook verification failures; backup job status; isolation-event counts.
- An on-call rota and escalation path, named by role (not person) in this repository.

## 10. Logging and error tracking

- Structured JSON logs; correlation id on every line (`05` §10).
- Sentry for error tracking (TECHNOLOGY-STACK). Scrub personal data before sending. Sentry projects are per environment.
- Log retention period **not defined**; legal review needed (`06` §9).

## 11. Backup and recovery

Source: PERFORMANCE §8; RPO/RTO proposed in MASTER-PRD §10.

- Automated encrypted database backups; point-in-time recovery where supported (RDS).
- S3 versioning and lifecycle policy.
- Backup access controls separate from application access.
- **Restore drills** into an isolated environment on a schedule, with verification of application and data consistency, not just file existence (PERF §8).
- Recovery runbook and named incident roles.
- **Per-tenant restore is not defined** (`04` T-02). A full restore affects all tenants and must be planned as such.
- Backup and restore must be tested before the pilot (MASTER-PRD §12 acceptance).

## 12. Documentation updates

Each release updates: change log; API documentation; runbooks touched by the change; ADRs for decisions made; traceability matrix (`10`).

## 13. Ownership

Ownership by role, not person, until the team is named:

| Area                       | Owner role                                |
| -------------------------- | ----------------------------------------- |
| Product scope and sign-off | Product owner                             |
| Architecture and standards | Technical lead                            |
| Tenancy and RLS            | Technical lead with security review       |
| Finance and payments       | Finance domain owner plus engineering     |
| Results and examinations   | Examination domain owner plus engineering |
| Security                   | Security lead or external reviewer        |
| Infrastructure and release | DevOps                                    |
| Compliance                 | Legal and institutional compliance        |

## 14. Readiness state

| Item                                | State                      |
| ----------------------------------- | -------------------------- |
| Local development setup             | Not created                |
| CI pipeline                         | Not created                |
| Migration tooling                   | Not created                |
| Staging and production environments | Not created                |
| Backup and restore                  | Not tested                 |
| Monitoring                          | Not created                |
| Rollback procedure                  | Written as principles only |

Nothing in this document is evidence that these exist.
