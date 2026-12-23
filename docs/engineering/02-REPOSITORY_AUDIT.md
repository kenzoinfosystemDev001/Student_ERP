# 02 — Repository Audit

**Date:** 2026-12-23 · **Branch:** `main` · **Commits:** 1 (`8a47372 first commit`) · **Working tree:** clean at start of work

Each finding is tagged **[Observed]** (verified by a command or by reading the file), **[Assumption]**, or **[Recommendation]**.

---

## 1. Commands and files inspected

| Action                                                            | Evidence                                                                                      |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `git status --short`                                              | Empty output: clean before this work. **[Observed]**                                          |
| `git branch --show-current`                                       | `main`. **[Observed]**                                                                        |
| `git log --oneline`                                               | One commit: `8a47372 first commit`. **[Observed]**                                            |
| Directory tree (excluding `.git`)                                 | 11 folders, 17 tracked files. **[Observed]**                                                  |
| `wc -l` on all tracked files                                      | 2,064 lines total. **[Observed]**                                                             |
| `git ls-files` filtered for env/gitignore/workflow/docker/package | Only `PACKAGE-MANIFEST.json` matched. **[Observed]**                                          |
| `ls -la` at root                                                  | `.git`, 11 doc folders, `PACKAGE-MANIFEST.json`, `README.md`. No `.gitignore`. **[Observed]** |
| Full read of all 17 documents                                     | See `01-PROJECT_UNDERSTANDING.md` §11. **[Observed]**                                         |
| Toolchain on host                                                 | Node v20.18.0, npm 10.8.2 present; `psql` not on PATH. **[Observed]**                         |

No application code, package manifest, lockfile, migration, test, CI workflow, container file or infrastructure code exists. The repository does not contain any `node_modules`, build output or secrets to exclude.

## 2. Repository classification

**Classification: documentation-only blueprint (pre-implementation).** **[Observed]**

It is not an empty repository (it has a coherent 17-file specification), not a partially initialised project (no scaffolding), not an existing application, not a monorepo, not a prototype, and contains no production functionality.

Because nothing is implemented, the "migration cost" of adopting the proposed monorepo is essentially zero. The usual warning about forcing an architecture onto an existing project does not apply. **[Observed]**

## 3. Inventory

| Area               | Existing implementation                              | Technology (specified)                                  | Status                                                              | Findings                                                                                   |
| ------------------ | ---------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Frontend           | None                                                 | Next.js + TypeScript (TECHNOLOGY-STACK)                 | Not implemented                                                     | No `apps/web`. Mobile deferred (PRD P2).                                                   |
| Backend            | None                                                 | NestJS + TypeScript                                     | Not implemented                                                     | No `apps/api`.                                                                             |
| Worker             | None                                                 | BullMQ on Redis                                         | Not implemented                                                     | Specified in SYSTEM-ARCHITECTURE §3.                                                       |
| AI service         | None                                                 | Python + FastAPI, "only where justified"                | Not implemented, not required in P0                                 | Correctly optional.                                                                        |
| Database           | None                                                 | PostgreSQL; Prisma with reviewed SQL migrations         | Implemented in Master Prompt 02 (raw SQL migrations; no Prisma yet) | Migrations, RLS and roles exist in `packages/database`. ORM choice still pending approval. |
| Schema notes       | SCHEMA-IMPLEMENTATION-NOTES.md with illustrative SQL | PostgreSQL DDL + RLS sketch                             | Illustrative only                                                   | RLS snippet has a blank-setting edge case (see S-02).                                      |
| Authentication     | None                                                 | OIDC Authorization Code + PKCE (SECURITY §2)            | Not selected                                                        | Identity provider not chosen (G-01).                                                       |
| Authorization      | None                                                 | RBAC + ABAC, default deny (SECURITY §3)                 | Specified                                                           | Scope tables not in DATABASE-DESIGN (R-05).                                                |
| API                | None                                                 | REST `/api/v1`, OpenAPI 3.x (API-CONTRACTS)             | Catalogue only                                                      | No OpenAPI file; endpoint catalogue exists.                                                |
| Testing            | None                                                 | Vitest/Jest, Supertest, RTL, Playwright, k6, ZAP        | Strategy only                                                       | No test runner, no tests.                                                                  |
| Infrastructure     | None                                                 | Terraform, Docker, ECS Fargate                          | Named, not written                                                  | No `infrastructure/`.                                                                      |
| CI/CD              | None                                                 | GitHub Actions                                          | Named, not written                                                  | No `.github/workflows/`.                                                                   |
| Deployment         | None                                                 | ECS, RDS Multi-AZ, CloudFront, WAF, S3, Secrets Manager | Diagram only                                                        | Region not chosen (G-02).                                                                  |
| Environment config | None                                                 | Secrets Manager                                         | Not created                                                         | No `.env.example`, no config schema.                                                       |
| Documentation      | 17 files, numbered folders                           | Markdown                                                | Complete as blueprint                                               | Conflicts in 01 §9. Missing `docs/` folder referenced by AI guidelines (C-05).             |
| Governance         | This folder (`docs/engineering/`)                    | Markdown                                                | Created by this task                                                | —                                                                                          |

## 4. Architecture observations

- **[Observed]** Documents are internally consistent on the core choices: modular monolith (ARCH ADR-001), PostgreSQL as system of record (ADR-002), shared DB with tenant_id and RLS (ADR-003), OIDC (ADR-004), API-first (ADR-005), no premature microservices (ADR-006).
- **[Observed]** The logical data model is well-normalised for the P0 domains. It uses `numeric(14,2)` for money, `timestamptz` for time, append-only ledger and audit, and composite tenant-safe foreign keys (DATABASE-DESIGN §4–5).
- **[Observed]** Business invariants are written as testable statements (CORE-BUSINESS-LOGIC) and are reused as test cases in TESTING §3.
- **[Observed]** The API contract catalogue (API-CONTRACTS §4) covers every P0 domain.
- **[Recommendation]** The data model is missing tables for several stated requirements (idempotency keys, sessions, scopes, support grants, certificates, concessions, moderation fields, consent). See `10-REQUIREMENT_TRACEABILITY_MATRIX.md` §4.

## 5. Existing strengths

1. Clear, explicit priority tiers (P0/P1/P2) with a "progressive delivery" principle (PRD §6).
2. Non-negotiable principles stated once (README) and repeated in standards.
3. Explicit "do not" rules for AI agents (AI-GUIDELINES "Working rules").
4. Acceptance criteria and a domain test matrix are already defined (PRD §12, TESTING §3).
5. Honest labelling of targets as "proposed" and of the blueprint as "not production-validated" (README).

## 6. Technical debt

Documentation debt rather than code debt:

| ID    | Item                                                                                                                       | Severity |
| ----- | -------------------------------------------------------------------------------------------------------------------------- | -------- |
| TD-01 | Three conflicting execution sequences (C-01).                                                                              | High     |
| TD-02 | Attendance/timetable dependency inverted (C-02).                                                                           | High     |
| TD-03 | Several API endpoints without a matching table (e.g. `POST /fee-assignments`, `POST /certificates`, `GET /notifications`). | High     |
| TD-04 | Overlapping "analytics" definitions (P0 dashboards vs prompt 10).                                                          | Medium   |
| TD-05 | No glossary of terms (e.g. "student" vs "applicant" vs "enrolment", "section" vs "offering").                              | Medium   |
| TD-06 | "Approved" status is undefined: no document records approval or sign-off.                                                  | High     |

## 7. Security concerns (documentary)

| ID   | Concern                                                                                                                                                                                                       | Evidence                                                                            | Severity               |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------- |
| S-01 | No secret-scanning or ignore rules: no `.gitignore` exists, so `.env` files could be committed by accident.                                                                                                   | `ls -la` shows no `.gitignore`. **[Observed]**                                      | High (before any code) |
| S-02 | RLS sketch uses `current_setting('app.tenant_id', true)::uuid`. An empty string (set but blank) makes the cast raise an error. That fails closed but produces an error path that must be handled, not leaked. | SCHEMA-IMPLEMENTATION-NOTES. **[Observed]** text; behaviour is standard PostgreSQL. | Medium                 |
| S-03 | Login and tenant resolution need to read memberships and tenant domains _before_ a tenant context exists. This path is not designed.                                                                          | DATABASE-DESIGN §3; SECURITY §4. **[Recommendation: design needed]**                | High                   |
| S-04 | Platform-operator and support access (cross-tenant) has no table or DB role defined.                                                                                                                          | FEATURE "Platform support access"; SECURITY §3.                                     | High                   |
| S-05 | Webhook processing needs a receipt table with tenant scope; `processed_events` has no `tenant_id`.                                                                                                            | DATABASE-DESIGN §3 Shared infrastructure.                                           | Medium                 |

## 8. Missing infrastructure

Not present: `.gitignore`, `.editorconfig`, `.nvmrc` or `engines`, root `package.json` and workspace config, lockfile, TypeScript base config, ESLint/Prettier config, Prisma schema, migration tooling, OpenAPI spec, Dockerfiles, `docker-compose` for local development, CI workflows, PR template, CODEOWNERS, SECURITY.md, LICENSE, `.env.example`, ADR folder, test harness.

These are not defects of a documentation pack, but each is required before prompt 02 can be verified (see `08-DEVELOPMENT_AND_DEPLOYMENT_GOVERNANCE.md` §9).

## 9. Risks (classified)

**Critical**

- R-01 — No approved source of truth. Documents describe requirements but no sign-off exists. Any implementation could claim compliance with a requirement nobody approved. Impact: rework and false completion claims.
- R-02 — Contradictory execution order (C-01, C-02). Following the wrong order would create an attendance model that cannot be linked to timetable slots.

**High**

- R-03 — Identity provider not selected (G-01). Blocks prompt 03 and MFA design.
- R-04 — Tenant-resolution and cross-tenant administration paths are undesigned (S-03, S-04).
- R-05 — Membership scopes (campus, department, programme), platform roles and support grants lack tables; the ABAC requirement cannot be enforced without them.
- R-06 — Payment idempotency has a unique key but no idempotency-key store for API `Idempotency-Key` headers (API-CONTRACTS §1 requires it for critical creates).
- R-07 — Journal balance invariant ("SUM(debit)=SUM(credit)") is stated but no database mechanism is defined. A check constraint on a single line cannot enforce it; a deferred constraint trigger or application-level posting service with DB checks is needed.
- R-08 — Region and residency not decided (G-02).

**Medium**

- R-09 — Policy values (attendance threshold, grading, rounding, refunds, retention) undefined (G-05).
- R-10 — Moderation requires original and adjusted values; `exam_marks` has no such columns (CORE §7).
- R-11 — Concessions and scholarships require reason, authority and history (PRD §9); no table exists.
- R-12 — Consent, data-principal requests and legal holds have no tables (SECURITY §9, DATABASE §8).

**Low**

- R-13 — Repository layout names folders that do not exist (C-06).
- R-14 — Placeholders for P1 modules have no detail (01 §10).

## 10. Verification status

| Check                  | Result                                                                                                                  |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Build                  | **Not applicable** — no buildable project.                                                                              |
| Tests                  | **Not applicable** — no tests exist.                                                                                    |
| Lint / typecheck       | **Not applicable** — no code.                                                                                           |
| Mermaid diagram syntax | See `03-SYSTEM_ARCHITECTURE.md` §12 for the validation actually performed.                                              |
| Secret scan            | Manual inspection: no secrets, keys, tokens or `.env` files in tracked files. **[Observed]** Automated scanner not run. |
| Deployability          | **Not verified** — nothing to deploy.                                                                                   |

## 11. Readiness

The repository was ready to start **Master Prompt 02** once the owner approved the sequence (C-01), the identity provider (G-01), the region (G-02) and the tenancy default (G-03). Prompt 02 was then built on the sequence approved in chat (ADR-007); G-01, G-02 and G-03 remain open. The repository is not ready for any production claim. See `PROMPT_02_EXECUTION_REPORT.md`.

**Status update after Prompt 02:** the items in the "Not present" list above are now present except: Prisma schema, OpenAPI spec, Dockerfiles, CI-run evidence (workflow written, not run on GitHub), PR template, CODEOWNERS, SECURITY.md, LICENSE and the ADR folder.
