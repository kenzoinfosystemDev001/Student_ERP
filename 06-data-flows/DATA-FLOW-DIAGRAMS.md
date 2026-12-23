# Data Flow Diagrams

## 1. Context diagram

```mermaid
flowchart LR
  PLATFORM[Platform Operator]
  COLLEGE[College Admin / Registrar]
  FACULTY[Faculty]
  STUDENT[Student]
  PARENT[Authorized Guardian]
  ERP((Student ERP SaaS))
  PAY[Payment Gateway]
  MSG[Email / SMS / Push]
  EDU[Education Ecosystem APIs]
  ERP --> PAY
  PAY --> ERP
  ERP --> MSG
  MSG --> ERP
  ERP <--> EDU
  PLATFORM <--> ERP
  COLLEGE <--> ERP
  FACULTY <--> ERP
  STUDENT <--> ERP
  PARENT <--> ERP
```

## 2. Level 1 container flow

```mermaid
flowchart TB
  ACTORS[Role-based users] --> UI[Web / Mobile UI]
  UI --> AUTH[Identity and access]
  AUTH --> API[API gateway / application API]
  API --> TENANT[Tenant and policy context]
  TENANT --> DOMAINS[Domain modules]
  DOMAINS --> DB[(Operational database)]
  DOMAINS --> FILES[(Private document storage)]
  DOMAINS --> OUTBOX[(Transactional outbox)]
  OUTBOX --> WORKERS[Background workers]
  WORKERS --> PROVIDERS[Payments / messaging / integrations]
  DOMAINS --> READ[Reporting read models]
  READ --> UI
  API --> AUDIT[(Audit trail)]
  WORKERS --> AUDIT
```

## 3. Admission flow

```mermaid
flowchart TD
  A[Applicant submits application] --> B[Validate fields and required documents]
  B --> C{Valid?}
  C -->|No| D[Return field-level errors]
  C -->|Yes| E[Persist submitted application]
  E --> F[Document verification queue]
  F --> G[Eligibility policy evaluation]
  G --> H{Eligible?}
  H -->|No| I[Record reason and decision]
  H -->|Yes| J[Merit / selection workflow]
  J --> K[Authorized offer approval]
  K --> L[Applicant accepts offer]
  L --> M[Create student and enrollment transaction]
  M --> N[Provision student portal membership]
  N --> O[Notify applicant and audit]
```

## 4. Attendance flow

```mermaid
flowchart TD
  A[Published timetable / authorized session] --> B[Faculty opens session]
  B --> C[Load enrolled students]
  C --> D[Mark attendance]
  D --> E[Validate enrollment and session]
  E --> F[Save records transactionally]
  F --> G[Submit / lock session]
  G --> H{Correction requested?}
  H -->|No| I[Attendance aggregate update]
  H -->|Yes| J[Authorized reviewer checks reason]
  J --> K{Approve?}
  K -->|Yes| L[Append correction and update effective record]
  K -->|No| M[Reject with reason]
  L --> I
  M --> I
  I --> N[Dashboard and policy alerts]
```

## 5. Payment flow

```mermaid
sequenceDiagram
  participant S as Student
  participant API as ERP API
  participant DB as PostgreSQL
  participant PG as Payment Gateway
  participant W as Webhook Worker
  S->>API: Request payment order
  API->>DB: Create pending payment + idempotency key
  API->>PG: Create provider order
  PG-->>API: Provider order reference
  API-->>S: Checkout details
  S->>PG: Complete payment
  PG->>API: Signed webhook
  API->>API: Verify signature and provider mapping
  API->>DB: Persist callback receipt / dedupe
  API-->>PG: Acknowledge
  API->>W: Enqueue idempotent processing
  W->>DB: Mark payment and allocate invoice
  W->>DB: Post balanced journal entry
  W->>DB: Write outbox event
  W-->>S: Receipt notification (asynchronous)
```

## 6. Examination result flow

```mermaid
flowchart TD
  A[Configure exam and grading policy] --> B[Register students]
  B --> C[Evaluate eligibility]
  C --> D[Enter / import marks]
  D --> E[Validate component limits]
  E --> F[Submit marks]
  F --> G[Moderation and approval]
  G --> H[Create immutable input snapshot]
  H --> I[Run deterministic result calculation]
  I --> J[Validate totals and policy exceptions]
  J --> K[Authorized result approval]
  K --> L[Publish versioned result]
  L --> M[Student portal and transcript]
  M --> N[Revaluation / correction workflow if requested]
```

## 7. Import flow

```mermaid
flowchart TD
  A[Upload file] --> B[Quarantine and malware scan]
  B --> C[Parse and map columns]
  C --> D[Normalize values]
  D --> E[Validate rows and duplicates]
  E --> F[Preview accepted / rejected rows]
  F --> G{Authorized commit?}
  G -->|No| H[Discard or retain draft]
  G -->|Yes| I[Idempotent batch commit]
  I --> J[Reconciliation report]
  J --> K[Audit and notify]
```

## 8. Trust boundaries

- Browser to API: all input is untrusted.
- API to database: tenant and authorization scope must already be resolved.
- API to object storage: private bucket and short-lived authorized access.
- Webhook to API: verify signature and replay/deduplication.
- Worker to external provider: secret-managed credentials, bounded retries.
- AI service: send minimum necessary data; validate and review output.
- Cross-tenant support access: explicit approval, time limit and audit.
