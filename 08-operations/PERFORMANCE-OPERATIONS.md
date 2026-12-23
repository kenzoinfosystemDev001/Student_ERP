# Performance, Reliability and Operations

## 1. Performance principles

- Measure before optimizing.
- Use pagination and bounded result sets.
- Avoid N+1 queries.
- Select only required columns.
- Use indexes based on real query plans.
- Cache only data with explicit invalidation and tenant-aware keys.
- Use async workers for heavy or slow tasks.
- Apply database connection pooling and sensible timeouts.
- Avoid unbounded concurrency and unbounded exports.

## 2. Initial SLOs

| Indicator | Initial target |
|---|---|
| Monthly availability | 99.9% |
| Common API read latency | p95 <300 ms |
| Optimized dashboard latency | p95 <500 ms |
| Server error rate | <0.5% sustained |
| Queue processing | Defined per job class and SLA |
| Recovery point | Proposed ≤15 minutes |
| Recovery time | Proposed ≤4 hours |

These are targets, not guarantees. Establish measurement windows, exclusions and alert thresholds before contractual commitments.

## 3. Load test scenarios

- Student portal login and dashboard peak.
- Concurrent attendance submission at class change.
- Admission deadline traffic.
- Fee payment initiation and callback burst.
- Result publication traffic.
- Bulk import and export.
- Multi-tenant mixed workload.
- Queue backlog and recovery.
- Database failover.
- Large report generation.

Use k6. Test realistic data distributions and concurrency patterns. Include p50, p95, p99, throughput, error rate, DB CPU, connection count, queue lag and memory.

## 4. Database performance

- Review slow query logs.
- Capture `EXPLAIN (ANALYZE, BUFFERS)`.
- Add indexes for measured high-frequency access paths.
- Keep transactions short.
- Do not perform network calls inside DB transactions.
- Use batch inserts for controlled imports.
- Use read replicas only for suitable stale-tolerant read workloads.
- Partition large append-heavy tables only after measured need.
- Archive old operational data according to retention policy.

## 5. Cache strategy

Candidate cache:
- Tenant configuration.
- Permission metadata with short TTL and invalidation.
- Course catalogue.
- Dashboard aggregates.
- Reference data.

Do not cache:
- Payment state as authoritative truth.
- Mutable exam marks without safe versioning/invalidation.
- Sensitive records under keys lacking tenant and user scope.

Cache key example:
`tenant:{tenantId}:campus:{campusId}:dashboard:{version}`

## 6. Queue design

- Separate queues by workload and priority.
- Bounded retries with exponential backoff and jitter.
- Dead-letter queue and operator replay process.
- Idempotent consumers.
- Per-tenant concurrency limits.
- Job timeout and maximum payload size.
- Store large files in object storage, not queue payloads.
- Track queue age, depth, failure and retry metrics.

## 7. Observability

Every service should emit:
- Structured JSON logs.
- Metrics for request rate, latency and errors.
- Distributed traces.
- Correlation/request ID.
- Tenant ID only where safe and necessary; avoid personal data in telemetry.
- Business metrics for admission, attendance, payment and result processing.

Alert on:
- API error and latency SLO burn.
- Database saturation and connection exhaustion.
- Queue age/depth.
- Failed payment processing.
- Webhook verification anomalies.
- Backup failures.
- Tenant isolation/security events.
- Certificate and secret expiry.

## 8. Backup and disaster recovery

- Automated encrypted database backups.
- Point-in-time recovery where supported.
- S3 versioning and lifecycle policy.
- Separate backup access controls.
- Periodic restore drills into isolated environment.
- Documented RPO/RTO and dependencies.
- Recovery runbook and named incident roles.
- Verify restored application and data consistency, not merely backup file existence.

## 9. Incident management

Severity:
- SEV-1: broad outage, confirmed cross-tenant exposure or critical data integrity failure.
- SEV-2: major core workflow unavailable.
- SEV-3: limited module degradation with workaround.
- SEV-4: minor issue / cosmetic.

Every incident: detect → triage → contain → recover → communicate → preserve evidence → postmortem → corrective actions.
