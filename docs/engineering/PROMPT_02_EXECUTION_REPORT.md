# Master Prompt 02 — Execution Report

Branch: `docs/engineering-governance` (working tree, **uncommitted**). Base commit `a4cd772`.

## 1. Preflight findings

- Repo had only governance docs in `docs/engineering/` and no code.
- Node v20.18.0, npm 10.8.2. pnpm via corepack failed, so npm workspaces were used.
- Docker installed but daemon not running. `psql` not installed.
- No `.env` files, no `.gitignore` before this work.
- A live database connection string was pasted into chat earlier. **It was not used, not written to any file, and not committed.** It was exposed in chat, so it should be rotated.

## 2. What was built

| Area      | Files                                                                                                                                                           |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace | `package.json` (npm workspaces, root scripts), `package-lock.json`, `tsconfig.base.json`, `eslint.config.mjs`, `.prettierrc.json`, `.gitignore`, `.env.example` |
| Config    | `packages/config/src/env.ts` (zod, redacted errors, TLS rule), tests                                                                                            |
| Database  | migrations `0001`, `0002`; `migrate.ts`; `tenant-context.ts`; `tenant-lifecycle.ts`; `pool.ts`; CLIs `migrate.ts`, `seed.ts`; tests                             |
| Infra     | `infrastructure/database/bootstrap-roles.sql`, `infrastructure/docker/docker-compose.yml`                                                                       |
| CI        | `.github/workflows/ci.yml`                                                                                                                                      |
| Docs      | `docs/engineering/DATABASE_FOUNDATION.md`, this report                                                                                                          |

## 3. Verification (real output, this machine)

| Gate           | Command                                     | Result                                                                   |
| -------------- | ------------------------------------------- | ------------------------------------------------------------------------ |
| Format         | `npx prettier --check ...`                  | All matched files use Prettier code style                                |
| Lint           | `npx eslint .`                              | exit 0, no problems                                                      |
| Typecheck      | `npm run typecheck`                         | exit 0, no errors                                                        |
| Build          | `npm run build`                             | exit 0, `dist/` emitted for both packages                                |
| Config tests   | `npm test` in `packages/config`             | 7 passed                                                                 |
| Database tests | `npm test` in `packages/database`           | 47 passed (4 files)                                                      |
| Migration CLI  | run twice on a throwaway PostgreSQL 17      | run 1: 2 applied; run 2: 0 applied, 2 already applied                    |
| Seed           | run twice on a throwaway PostgreSQL 17      | counts after two runs: 1 tenant, 1 campus, 1 department, 1 academic year |
| Mutation       | campus RLS policy changed to `USING (true)` | 12 of 22 isolation tests failed; file restored and verified              |
| CI YAML        | parsed with js-yaml                         | 1 job, 8 steps                                                           |
| Compose YAML   | parsed with js-yaml                         | service `postgres`                                                       |

Database test breakdown: isolation 22, migrations 10, host resolution 7, unit 8. Test files run one at a time (`fileParallelism: false`) because each starts its own cluster.

### Defects found and fixed during verification

1. Migration 0002 granted schema usage on `public`, which `erp_migrator` cannot do. Removed; the admin bootstrap owns that grant.
2. `ALTER FUNCTION ... OWNER TO erp_lookup` failed, since `erp_lookup` has no CREATE on `public`. Privileged functions moved to a dedicated `erp_private` schema owned by `erp_lookup`, with runtime search paths set.
3. Engine declaration `>=20.18` was wrong: a transitive ESLint package requires Node 20.19+. Changed to `>=20.19.0 <23`. This machine runs 20.18, so `npm install` warns locally; CI uses Node 22.
4. Lint: test files were outside every tsconfig, CLI console output was blocked, and two numbers were in template literals. Fixed by a checking tsconfig that includes tests, a CLI-only `no-console` exception, and `String()` conversion. Teardown `?.` is allowed in test files only, since `afterAll` may run after a failed `beforeAll`.

## 4. Acceptance against the prompt

| Requirement                                    | Status                                                                  |
| ---------------------------------------------- | ----------------------------------------------------------------------- |
| Monorepo with shared config                    | Done (npm workspaces, two packages)                                     |
| Strict TypeScript, lint, format                | Done, passing                                                           |
| Tenant model, shared schema with `tenant_id`   | Done                                                                    |
| RLS fail-closed, FORCE on all tenant tables    | Done, tested                                                            |
| Runtime role cannot bypass RLS                 | Done, tested (privilege and attribute checks)                           |
| Composite tenant-safe foreign keys             | Done, tested (ISO-04)                                                   |
| Lifecycle enforced in DB and TS, parity tested | Done (36 pairs)                                                         |
| Append-only platform audit log                 | Done, tested                                                            |
| Forward-only migrations with checksums         | Done, tested                                                            |
| Env validation, no secret values in errors     | Done, tested                                                            |
| Idempotent seed, refuses production            | Done, verified twice                                                    |
| CI workflow                                    | Written and YAML-valid. **Has not run on GitHub.**                      |
| Local Postgres compose                         | Written and YAML-valid. **Container not started (Docker not running).** |
| Integration tests against real Postgres        | Done (embedded PostgreSQL 17.12 binaries)                               |

## 5. Not done, and why

- **`apps/api` and health endpoints.** Framework (NestJS or other) is an unapproved decision (ADR-001..006 pending). Building it now would lock in a choice the governance set says is pending.
- **`apps/web`.** Same reason (Next.js pending).
- **ORM.** Prisma is unapproved. Migrations are raw SQL, which is reversible if an ORM is later chosen.
- **Identity provider** (G-01), **region and data residency** (G-02), **tenancy default ADR-003**, and **DPDP legal review**. Each is a blocker for production decisions, not for this foundation.
- **Hostname verification** (proof of domain ownership). `verification_status` is stored but no verification flow exists.
- **Backups and restore drills.** Not configured.

## 6. Decisions needed from you

1. Approve or replace the framework and ORM stack (affects the next prompt).
2. Choose the identity provider.
3. Choose the hosting region.
4. Approve tenancy default ADR-003 (shared schema with RLS, as built here).
5. Whether to commit this work to `docs/engineering-governance` and open a PR.
6. Rotate the database password that was pasted into chat.

## 7. Files to review first

- `packages/database/migrations/0002_row_level_security.sql`: policies and privileged functions.
- `packages/database/tests/isolation.test.ts`: the proof that tenants cannot see each other.
- `infrastructure/database/bootstrap-roles.sql`: role model.
