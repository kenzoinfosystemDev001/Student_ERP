# 03 — System Architecture

**Date:** 2026-12-23 · **Status:** Proposed — pending owner approval (see `09-ARCHITECTURE_DECISION_RECORD.md`) · **Derived from:** SYSTEM-ARCHITECTURE.md, TECHNOLOGY-STACK.md, DATA-FLOW-DIAGRAMS.md, DOMAIN-MODULES.md, README.md.

---

## 1. Architecture approach

**Modular monolith** for the initial product: one deployable API with strict internal modules, plus separately scaled background **worker processes** built from the same codebase. The AI service is a separate deployable only when a later prompt justifies it.

Why this and not microservices:

- Enrolment, results and finance need ACID transactions across domains (CORE §2, §4, §8). A distributed design turns these into sagas for no measured gain.
- The team described in IMPLEMENTATION-ROADMAP is small. Operating many services costs more than it saves.
- Module boundaries are enforced in code (import rules and tests), so extraction stays possible later (ADR-006).

**Extraction triggers** (any one, with evidence): independent scaling need, a separate security boundary, a separate team owning a domain, or a release cadence conflict.

## 2. System context

```mermaid
flowchart LR
  PO["Platform operator"]
  ADM["Institution admin and registrar"]
  FAC["Faculty and department head"]
  STU["Student"]
  GRD["Parent or guardian"]
  ERP["Student ERP SaaS"]
  PAY["Payment gateway"]
  MSG["Email, SMS and push providers"]
  EDU["Education ecosystem APIs (ABC, APAAR, NAD)"]
  IDP["OIDC identity provider"]
  PO --> ERP
  ADM --> ERP
  FAC --> ERP
  STU --> ERP
  GRD --> ERP
  ERP --> IDP
  ERP --> PAY
  PAY -->|"signed webhook"| ERP
  ERP --> MSG
  ERP <-->|"only after authorisation"| EDU
```

Note: ABC, APAAR and NAD are named in SECURITY §9. Each requires institutional authorisation and an approved interface. They are not promised by this architecture.

## 3. Repository and application structure

The blueprint names this target layout (TECHNOLOGY-STACK). **Create each folder only in the prompt that first needs it** (repository finding C-06).

```mermaid
flowchart TB
  ROOT["repository root"]
  ROOT --> APPS["apps"]
  ROOT --> PKGS["packages"]
  ROOT --> INF["infrastructure"]
  ROOT --> DOCS["docs"]
  ROOT --> TESTS["tests"]
  APPS --> WEB["apps/web  Next.js"]
  APPS --> API["apps/api  NestJS modular monolith"]
  APPS --> WRK["apps/worker  BullMQ processors"]
  APPS --> AIS["apps/ai-service  FastAPI, later"]
  APPS --> MOB["apps/mobile  React Native, P2"]
  PKGS --> UI["packages/ui  design system"]
  PKGS --> TYPES["packages/types  shared API types"]
  PKGS --> VAL["packages/validation  shared schemas"]
  PKGS --> DB["packages/database  Prisma schema and SQL migrations"]
  PKGS --> PERM["packages/permissions  permission codes only"]
  PKGS --> CLI["packages/api-client  generated from OpenAPI"]
  PKGS --> EVT["packages/event-contracts  event envelopes"]
  INF --> TF["infrastructure/terraform"]
  INF --> DKR["infrastructure/docker"]
```

Rule: a shared package contains primitives and contracts only. Business rules stay in the owning API module (SYSTEM-ARCHITECTURE §5).

## 4. Component architecture

```mermaid
flowchart TB
  BROWSER["Browser or mobile client"]
  EDGE["CDN, WAF and load balancer"]
  WEB["Next.js web app"]
  API["NestJS API"]
  AUTHN["Authentication guard and tenant resolver"]
  AUTHZ["Authorisation service RBAC plus ABAC"]
  MODS["Domain modules"]
  AUDIT["Audit writer"]
  OUTBOX["Outbox table written in the same transaction"]
  DBW[("PostgreSQL primary with RLS")]
  REDIS[("Redis cache and BullMQ queues")]
  S3[("Private object storage")]
  WORKER["Worker processes"]
  OBS["Logs, metrics, traces and Sentry"]
  BROWSER --> EDGE --> WEB
  WEB -->|"HTTPS JSON"| API
  API --> AUTHN --> AUTHZ --> MODS
  MODS --> DBW
  MODS --> AUDIT --> DBW
  MODS --> OUTBOX --> DBW
  MODS --> S3
  MODS --> REDIS
  OUTBOX -->|"poll and publish"| WORKER
  WORKER --> REDIS
  WORKER --> DBW
  WORKER --> S3
  API --> OBS
  WORKER --> OBS
```

## 5. Backend architecture

Layers inside `apps/api`, per module:

| Layer               | Contains                                                                            | Must not contain                        |
| ------------------- | ----------------------------------------------------------------------------------- | --------------------------------------- |
| Controller          | HTTP mapping, DTO validation, error mapping                                         | Business rules, direct DB access        |
| Application service | Command handling: authenticate, scope, authorise, validate, transact, audit, outbox | HTTP types                              |
| Domain              | Entities, state machines, calculations, invariants (pure TypeScript)                | Framework imports, I/O                  |
| Repository          | Tenant-scoped queries, owned by the module                                          | Queries against another module's tables |
| Adapter             | Payment, messaging, storage, identity provider                                      | Business decisions                      |

Every command follows CORE-BUSINESS-LOGIC §1: authenticate → resolve membership and scope → authorise → validate → transact → persist state with audit and outbox → return a stable id.

## 6. Frontend architecture

**Recommendation (not in the source documents):** Next.js App Router with server components for authenticated data pages, and client components only for interactive forms. The browser holds no institutional records as the source of truth (AI-GUIDELINES "Working rules"). Confirm the App Router choice in prompt 02 before code exists.

- One portal shell per role family: admin, faculty, student, finance, parent (TESTING, Phase 6).
- Permission-aware rendering uses the permission list returned by `GET /auth/me`. The server still checks every call.
- Forms validate with the same shared schema the API uses (`packages/validation`).
- Each page implements loading, error, empty and forbidden states (TESTING §4).

## 7. Domain boundaries and ownership

The thirteen modules in `01-PROJECT_UNDERSTANDING.md` §6 are the bounded contexts. Ownership rules from SYSTEM-ARCHITECTURE §4 apply. Two rules are most often broken and need tests:

1. **Attendance correction approval** belongs to Attendance, not Academics.
2. **Notifications** never hold authoritative state. A notification failure must not change a business result (CORE §10).

## 8. Dependency rules

- Controllers do not contain rules; application services do not import controllers.
- A module reads another module's data only through its exported service or query contract.
- No circular module imports. Enforced by a dependency-cruiser or equivalent check in CI (recommendation; tool choice needs approval per ADR-REC-06).
- Cross-module changes use application orchestration or domain events. Event consumers are idempotent.
- Reporting reads authorised read models; it must not bypass module contracts.

```mermaid
flowchart LR
  IDN["Identity"] --> TEN["Tenant"]
  INS["Institution"] --> TEN
  ADMS["Admissions"] --> SIS["SIS"]
  ADMS --> INS
  SIS --> INS
  ACA["Academics"] --> SIS
  ACA --> INS
  TT["Timetable"] --> ACA
  ATT["Attendance"] --> TT
  ATT --> ACA
  EXM["Examination"] --> ACA
  EXM --> ATT
  FIN["Finance"] --> SIS
  FIN --> ACA
  DOC["Documents"] --> TEN
  NOT["Notification"] --> TEN
  REP["Reporting read models"] --> ATT
  REP --> EXM
  REP --> FIN
  REP --> SIS
```

Arrows mean "depends on". The graph contains no cycles, which is an acceptance criterion for prompt 02.

## 9. Multi-tenant architecture

```mermaid
flowchart TB
  REQ["Incoming request with session cookie"]
  RES["Tenant resolver: host lookup, then membership check"]
  CTX["Request context: user, tenant, membership, scope"]
  TX["Begin transaction and SET LOCAL tenant setting"]
  REPO["Repository query with tenant_id filter"]
  RLS{"Row-level security policy matches tenant_id?"}
  ROWS["Tenant rows returned"]
  DENY["Zero rows or error, fail closed"]
  CACHE[("Cache keys include tenant id")]
  FILES[("Object keys include tenant prefix and opaque id")]
  JOBS[("Job payload carries tenant id, re-validated by worker")]
  REQ --> RES --> CTX --> TX --> REPO --> RLS
  RLS -->|"yes"| ROWS
  RLS -->|"no"| DENY
  CTX --> CACHE
  CTX --> FILES
  CTX --> JOBS
```

Full tenancy rules are in `04-MULTI_TENANCY_GOVERNANCE.md`. Three layers apply: application authorisation, composite foreign keys, and RLS as defence in depth.

## 10. Authentication and authorisation flow

```mermaid
sequenceDiagram
  participant U as User browser
  participant W as Next.js web
  participant A as NestJS API
  participant I as OIDC provider
  participant D as PostgreSQL
  U->>W: Open tenant host
  W->>A: Resolve tenant from host
  A->>D: Lookup tenant domain via restricted function
  A-->>W: Tenant public branding and login route
  U->>I: Authorisation code request with PKCE
  I-->>U: Redirect with authorisation code
  U->>A: Exchange code via callback
  A->>I: Token request with PKCE verifier
  I-->>A: ID token and tokens
  A->>A: Verify signature issuer audience and nonce
  A->>D: Load memberships for subject in restricted lookup
  A-->>U: Set HttpOnly SameSite session cookie
  U->>A: API request with cookie
  A->>A: Resolve membership in the session and check tenant status
  A->>D: Begin transaction and set tenant context
  A->>A: Check permission and scope for the resource
  A-->>U: Response or 403 or 404
```

Open design item (partly resolved in Prompt 02): the `Lookup tenant domain` step runs before tenant context exists. It now uses the narrow `SECURITY DEFINER` function `erp_private.resolve_tenant_by_hostname`, which returns only the tenant id, slug, legal name and status for verified hostnames (tested in `host-resolution.test.ts`). The `Load memberships` step is not built; it is due in prompt 03.

## 11. Core data-flow overview

```mermaid
flowchart LR
  CL["Client command"] --> API["API command handler"]
  API --> VAL["Validate and authorise"]
  VAL --> DOM["Domain rules and invariants"]
  DOM --> TXN[("Transaction: state, audit row, outbox row")]
  TXN --> RESP["Response with stable id"]
  TXN --> OB[("Outbox")]
  OB --> WK["Worker"]
  WK --> EXT["Provider or read model"]
  WK --> PIDS[("processed_events for dedup")]
```

Synchronous work: authentication, profile reads, standard CRUD, normal-sized attendance, payment order creation. Asynchronous work: imports and exports, large result runs, notifications, malware scan and OCR, reconciliation, analytics aggregation, integration sync (ARCH §6).

## 12. External integration architecture

```mermaid
flowchart LR
  ERP["ERP API and workers"]
  SEC["Secrets Manager"]
  PSP["Payment provider"]
  WHK["Payment webhook endpoint"]
  RAW[("Raw callback receipt, restricted access")]
  MAIL["Email provider"]
  SMS["SMS provider"]
  AV["Malware scan service"]
  EDU["Education APIs, authorised only"]
  ERP -->|"credentials fetched at runtime"| SEC
  ERP -->|"create order"| PSP
  PSP -->|"signed callback"| WHK
  WHK -->|"verify signature then store"| RAW
  RAW -->|"enqueue idempotent job"| ERP
  ERP --> MAIL
  ERP --> SMS
  ERP --> AV
  ERP -.->|"after approval"| EDU
```

Each adapter has a contract test with a provider sandbox or recorded fixture. A fixture is not evidence of a live integration.

## 13. Deployment architecture

Source: SYSTEM-ARCHITECTURE §3. Proposed defaults; region and residency are not decided (G-02).

```mermaid
flowchart TB
  NET((Internet)) --> CF["CloudFront"]
  CF --> WAF["AWS WAF"]
  WAF --> ALB["Application load balancer"]
  ALB --> WEBT["ECS web tasks"]
  ALB --> APIT["ECS API tasks"]
  APIT --> RDS[("RDS PostgreSQL Multi-AZ")]
  APIT --> EC[("ElastiCache Redis")]
  APIT --> S3[("Private S3 bucket")]
  APIT --> SM["Secrets Manager"]
  APIT --> OBS["CloudWatch and OpenTelemetry"]
  EC --> WKT["ECS worker tasks"]
  WKT --> RDS
  WKT --> S3
  WKT --> SM
  WKT --> OBS
```

## 14. Environment separation

```mermaid
flowchart LR
  LOC["Local development: Docker Postgres, seed data, fake providers"]
  CI["Automated test: ephemeral Postgres per run, sandbox providers"]
  STG["Staging: production-like, masked or synthetic data, separate account"]
  PRD["Production: separate AWS account, no developer access by default"]
  LOC --> CI --> STG --> PRD
  STG -. "no production credentials" .- PRD
  LOC -. "no production data" .- PRD
```

Full environment rules are in `08-DEVELOPMENT_AND_DEPLOYMENT_GOVERNANCE.md`.

## 15. Technology decisions (summary)

Full register in `09-ARCHITECTURE_DECISION_RECORD.md`. Summary:

| Layer           | Decision                                                          | Status                                                             |
| --------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------ |
| Architecture    | Modular monolith with worker processes                            | Proposed                                                           |
| Web             | Next.js + TypeScript                                              | Proposed (documented default)                                      |
| API             | NestJS + TypeScript                                               | Proposed (documented default)                                      |
| ORM             | Prisma plus reviewed SQL for RLS, partial indexes and constraints | Proposed; limits noted in ADR                                      |
| Database        | PostgreSQL                                                        | Proposed                                                           |
| Queue and cache | Redis with BullMQ                                                 | Proposed; consistency rules in `07-PERFORMANCE_AND_SCALABILITY.md` |
| Object storage  | Private S3                                                        | Proposed                                                           |
| Identity        | Mature OIDC provider, not chosen                                  | **Pending approval**                                               |
| Cloud           | AWS ECS Fargate, RDS, CloudFront, WAF                             | Proposed; region **pending approval**                              |
| IaC             | Terraform                                                         | Proposed                                                           |
| CI/CD           | GitHub Actions                                                    | Proposed                                                           |
| Observability   | OpenTelemetry, CloudWatch, Sentry                                 | Proposed                                                           |

## 16. Architecture verification status

| Diagram                 | Parser result (Mermaid 11) | Note                                |
| ----------------------- | -------------------------- | ----------------------------------- |
| §2 System context       | Pass                       |                                     |
| §3 Repository structure | Pass                       |                                     |
| §4 Component            | Pass                       |                                     |
| §8 Module dependency    | Pass                       | Also checked by reading: no cycles. |
| §9 Multi-tenant         | Pass                       |                                     |
| §10 Auth sequence       | Pass                       |                                     |
| §11 Data flow           | Pass                       |                                     |
| §12 Integrations        | Pass                       |                                     |
| §13 Deployment          | Pass                       |                                     |
| §14 Environments        | Pass                       |                                     |

## 17. Diagram validation

Method: every ` ```mermaid ` block was parsed with the Mermaid 11 parser (`mermaid.parse`) under jsdom, in a scratch directory outside the repository. Result: 10 of 10 blocks parse. Parsing checks syntax only. It does not check that the diagram is correct. Correctness was checked by reading against the source documents.
