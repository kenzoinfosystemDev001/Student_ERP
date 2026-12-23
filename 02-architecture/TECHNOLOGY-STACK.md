# Technology Stack and Engineering Standards

## Proposed stack

| Layer | Choice | Rationale |
|---|---|---|
| Web | Next.js + TypeScript | Mature React ecosystem and SSR |
| API | NestJS + TypeScript | Modular backend and dependency injection |
| ORM | Prisma | Type-safe data access |
| Database | PostgreSQL | Relational integrity and transactions |
| Cache/queue | Redis + BullMQ | Cache and background job processing |
| Storage | Amazon S3 | Durable private object storage |
| AI service | Python + FastAPI | Isolated AI/OCR integrations |
| Mobile | React Native | Shared mobile ecosystem |
| Cloud | AWS ECS Fargate | Managed container execution |
| IaC | Terraform | Repeatable infrastructure |
| CI/CD | GitHub Actions | Repository-native automation |
| Observability | OpenTelemetry + CloudWatch + Sentry | Logs, metrics, traces and errors |

## Standards

- TypeScript strict mode.
- ESLint and formatter enforced in CI.
- Explicit DTOs and runtime validation.
- No `any` without documented justification.
- No circular module dependencies.
- No business logic in React components.
- No raw SQL without parameterization and review.
- No unbounded queries.
- No silent catch blocks.
- Stable error codes.
- Feature flags for staged rollout.
- Dependency updates and security scanning.
- Conventional commits or consistent commit format.

## Repository organization

```text
apps/
  web/
  api/
  worker/
  ai-service/
  mobile/
packages/
  ui/
  types/
  validation/
  database/
  permissions/
  api-client/
  event-contracts/
infrastructure/
  terraform/
  docker/
docs/
tests/
```

Start with the modules and applications actually required. Do not create empty scaffolding for every future module.
