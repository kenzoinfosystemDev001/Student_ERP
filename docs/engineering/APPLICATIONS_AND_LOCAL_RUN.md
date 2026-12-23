# Applications and Local Run

Status: API and web shell implemented on top of the Prompt 02 database foundation. Authentication is not built, so the data endpoints are public to anyone who can reach a verified institution hostname. Do not load real student data until Prompt 03 (identity) is complete.

## 1. What runs

| App      | Path                | Port           | Role                                                                                               |
| -------- | ------------------- | -------------- | -------------------------------------------------------------------------------------------------- |
| API      | `apps/api`          | 4000           | NestJS. Health, readiness, tenant profile, campus list. Tenant chosen only by the `Host` header.   |
| Web      | `apps/web`          | 3000           | Next.js (App Router). Server-rendered tenant page. Calls the API server-side with the page's Host. |
| Database | `packages/database` | 5432 (compose) | PostgreSQL 17, migrations, RLS, seed.                                                              |

Endpoints:

- `GET /health`: liveness, no database call.
- `GET /ready`: 200 when the database answers, 503 otherwise.
- `GET /v1/tenant`: public profile of the tenant that owns the Host. Requires a verified hostname.
- `GET /v1/campuses`: campuses of that tenant (row-level security applies).

Unknown or unverified hosts get a plain 404 that does not reveal whether a tenant exists.

## 2. How the tenant is chosen

1. The request's `Host` header (port stripped, lower-cased, validated as a hostname) is looked up with `erp_private.resolve_tenant_by_hostname`. Only `verified` domains resolve.
2. The resolved tenant id is passed to `withTenantTransaction`, which sets `app.tenant_id` for that transaction only.
3. `X-Tenant-Id` and `X-Forwarded-Host` headers are ignored. Tests prove this (`apps/api/tests/api.test.ts`).

The web server forwards the Host of the page the user opened. Node's `fetch` cannot set `Host`, so `apps/web/lib/api.ts` uses `node:http`. The API base URL is read from the environment, never from the request.

## 3. Verification

| Check                                     | Result                                                                                                                                    |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| API tests (real PostgreSQL 17)            | 11 passed: health, readiness, host resolution, A/B campus isolation, forged headers ignored, unknown and unverified hosts, malformed host |
| Web build                                 | Compiles; routes `/` (dynamic) and not-found                                                                                              |
| Live run, local database                  | `/health` 200, `/ready` 200, `dev.localhost` returns Development Institute and campus MAIN, unknown host returns 404                      |
| Browser                                   | `http://dev.localhost:3000/` renders the tenant name, status, host and campus table                                                       |
| Lint, typecheck, format, build, all tests | Pass (see `PROMPT_02_EXECUTION_REPORT.md` for the commands)                                                                               |

## 4. Running locally

Prerequisites: Node 20.19 or later (the engine declared in `package.json`; Node 22 is used in CI), and a PostgreSQL 17 database. The development database used during this build ran on `127.0.0.1:5433`.

```powershell
npm install
npm run build
npm run migrate
npm run seed -w @erp/database
```

Start the API and the web app in two terminals. `--env-file` loads `.env`; it needs Node 20.6 or later.

```powershell
node --env-file=.env apps/api/dist/main.js
```

```powershell
$env:API_INTERNAL_URL = "http://127.0.0.1:4000"
npm run start -w @erp/web
```

Open `http://dev.localhost:3000/`. Browsers resolve `*.localhost` to the local machine.

## 5. Limits and next steps

- **No authentication.** Anyone who can reach `dev.localhost` can read the campus list. This is acceptable for development data only. Prompt 03 adds identity and membership checks.
- **Host-based tenant selection** is the first step of the boundary, not the whole of it. The API must also check that the authenticated user belongs to the resolved tenant (Prompt 03).
- **No hostname verification flow.** Domains are verified by the seed or by a direct database write. Ownership proof (DNS or similar) is not built.
- **Framework and ORM** are still awaiting approval (ADR-001 to ADR-006). NestJS and Next.js were chosen because they are the documented stack; a change would be a rewrite of `apps/`.
- **Compose database** has not been started in this environment (Docker was not running); the local database above was an embedded PostgreSQL 17 instance.
