# System Architecture

## 1. Architecture decision

Use a **modular monolith** for the initial product, with independently scalable background workers and a separately deployable AI service only when needed. This provides clear domain boundaries without the operational overhead of premature microservices.

## 2. Logical architecture

```mermaid
flowchart TB
  U[Admin / Faculty / Student / Parent] --> EDGE[DNS + CDN + WAF + Load Balancer]
  EDGE --> WEB[Next.js Web Application]
  WEB --> API[NestJS API]
  API --> AUTH[OIDC Identity Provider]
  API --> MOD[Domain Modules]
  MOD --> DB[(PostgreSQL)]
  MOD --> CACHE[(Redis)]
  MOD --> OBJ[(Private Object Storage)]
  MOD --> OUTBOX[Transactional Outbox]
  OUTBOX --> WORKER[Background Workers]
  WORKER --> MSG[Email / SMS / Push Providers]
  WORKER --> PAY[Payment Gateway]
  WORKER --> AI[Optional AI Service]
  WORKER --> INT[External Education Integrations]
  API --> OBS[Logs / Metrics / Traces]
  WORKER --> OBS
```

## 3. Deployment view

```mermaid
flowchart TB
  INTERNET((Internet)) --> CF[CloudFront]
  CF --> WAF[AWS WAF]
  WAF --> ALB[Application Load Balancer]
  ALB --> WEB[ECS Web Tasks]
  ALB --> API[ECS API Tasks]
  API --> RDS[(RDS PostgreSQL Multi-AZ)]
  API --> REDIS[(ElastiCache Redis)]
  API --> S3[(Private S3)]
  API --> Q[Redis Queue / BullMQ]
  Q --> WORKER[ECS Worker Tasks]
  WORKER --> S3
  WORKER --> PROVIDERS[External Providers]
  API --> SECRETS[Secrets Manager]
  WORKER --> SECRETS
  API --> CW[CloudWatch / OTel]
  WORKER --> CW
```

## 4. Module boundaries

| Module | Owns | Must not own |
|---|---|---|
| Tenant | Tenant lifecycle, plan and tenant context | Student academic rules |
| Identity | User identity and memberships | Domain-specific approval logic |
| Institution | Campus, departments and configuration | Payment posting |
| Admissions | Applicant and admission decisions | Student academic results |
| SIS | Student master and enrollment history | Authentication credentials |
| Academics | Curriculum, course and registration | Attendance correction approval |
| Attendance | Sessions and attendance records | Timetable authoring |
| Timetable | Scheduling and resource conflicts | Academic grading |
| Examination | Exam, marks and result lifecycle | Payment gateway credentials |
| Finance | Fees, payments and ledger | SaaS subscription entitlement |
| Documents | File metadata and access policy | Domain approval decisions |
| Notification | Delivery and templates | Authoritative business state |
| Reporting | Read models and exports | Write-side domain invariants |

## 5. Dependency rules

- Domain modules expose application services or internal contracts.
- Controllers validate input and delegate; they do not implement business rules.
- A module must not query another module's tables directly without an approved repository/query contract.
- Cross-module changes use application orchestration or domain events.
- Event consumers must be idempotent.
- Avoid circular dependencies.
- Reporting consumes authorized read models; it does not become a backdoor to tenant data.
- Shared packages contain primitives, not business logic that belongs to a domain.

## 6. Synchronous vs asynchronous

Synchronous:
- Authentication and authorization.
- Student profile reads.
- Standard CRUD.
- Attendance submission for normal-sized classes.
- Payment order creation.

Asynchronous:
- Bulk imports and exports.
- Large result calculations.
- Notifications.
- Document OCR and malware scanning.
- Reconciliation batches.
- Analytics aggregation.
- Integration synchronization.

## 7. Eventing

Use a transactional outbox: persist business changes and an outbox event in the same database transaction. Workers publish/process events and mark them delivered. Consumers store processed event IDs or use idempotency keys to prevent duplicate effects.

Example event envelope:

```json
{
  "eventId": "uuid",
  "eventType": "admission.application.accepted",
  "tenantId": "uuid",
  "occurredAt": "2026-12-23T08:00:00Z",
  "aggregateType": "AdmissionApplication",
  "aggregateId": "uuid",
  "schemaVersion": 1,
  "correlationId": "uuid",
  "payload": {}
}
```

Do not place sensitive student data in event payloads unless required. Prefer identifiers and fetch authorized data at the consumer.

## 8. Architecture decision records

### ADR-001: Modular monolith first
Decision: one deployable API with strict modules. Revisit extraction only when independent scaling, security boundary, team ownership or release cadence demonstrates a real need.

### ADR-002: PostgreSQL as system of record
Decision: relational transactions and constraints are essential for enrollment, results and finance. Use JSONB only for bounded configurable metadata, not core relationships.

### ADR-003: Shared database with tenant isolation as default
Decision: tenant_id, composite constraints, PostgreSQL RLS and application authorization. Enterprise dedicated database is a deployment option, not a separate product codebase.

### ADR-004: OIDC identity
Decision: use a mature OIDC provider; application stores user profile and tenant memberships. Do not invent a bespoke authentication protocol.

### ADR-005: API-first
Decision: versioned REST APIs with OpenAPI contracts. Use webhooks for external event callbacks and internal events for asynchronous work.

### ADR-006: No premature microservices
Decision: extract only after evidence from profiling, team boundaries or operational scaling.
