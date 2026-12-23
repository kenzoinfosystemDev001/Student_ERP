# 07 — Performance and Scalability

**Date:** 2026-12-23 · **Status:** Principles and proposed targets. **No measurements exist; the repository contains no running system.** · **Derived from:** PERFORMANCE-OPERATIONS.md §1–9; MASTER-PRD §10; SYSTEM-ARCHITECTURE §6–7; CORE §5, §7.

---

## 1. Workload categories and assumptions

The source names the peaks but gives no user counts. The figures below are **assumptions** for planning and must be replaced by pilot measurements.

| Workload                             | Peak pattern (source)             | Assumed scale (not in source)                       | Sync or async                                             |
| ------------------------------------ | --------------------------------- | --------------------------------------------------- | --------------------------------------------------------- |
| Student portal login and dashboard   | Morning peak, results day         | Thousands of concurrent sessions per large tenant   | Sync                                                      |
| Attendance submission                | Class change, all faculty at once | Several hundred sessions per minute across a campus | Sync for normal class size                                |
| Admission deadline traffic           | Last 48 hours before deadline     | Burst of applications and document uploads          | Sync for submit; async for document scan and verification |
| Fee payment initiation and callbacks | Fee due dates; callback bursts    | Hundreds of payments per minute at peak             | Sync order creation; async callback processing            |
| Result publication                   | Single event, large tenant        | Tens of thousands of result rows per run            | Async calculation; publication as one versioned action    |
| Bulk import and export               | Onboarding, year start            | Files with tens of thousands of rows                | Async                                                     |
| Reports and exports                  | Accreditation, month-end          | Large aggregates                                    | Async, expiring links                                     |
| Notifications                        | Triggered by events               | Bulk messages to whole cohorts                      | Async with rate limits                                    |
| Dashboards                           | Frequent read                     | Aggregated counts per role                          | Precomputed or bounded                                    |
| Multi-tenant mixed workload          | Many tenants at once              | Several tenants of different sizes                  | Per-tenant limits                                         |

Assumption to validate in Phase 0 (roadmap): number of tenants in year one, students per tenant, peak concurrency per tenant.

## 2. Performance targets

From PERFORMANCE §2 and MASTER-PRD §10. All are **proposed** until measured against pilot usage (PRD §10: "targets must be measured and revised").

| Indicator               | Target                               | Status                                           |
| ----------------------- | ------------------------------------ | ------------------------------------------------ |
| Monthly availability    | 99.9% excluding agreed maintenance   | Proposed; requires approval before any contract  |
| Common API read p95     | < 300 ms under agreed load           | Proposed                                         |
| Optimised dashboard p95 | < 500 ms with precomputed aggregates | Proposed                                         |
| Server error rate       | < 0.5% sustained                     | Proposed                                         |
| Recovery point          | ≤ 15 minutes                         | Proposed; subject to tested design               |
| Recovery time           | ≤ 4 hours                            | Proposed; subject to tested design               |
| Queue processing        | Defined per job class                | **Not defined in source**; must be set per class |

Measurement rules: define the window, exclusions (maintenance) and alert thresholds before any contractual commitment (PERFORMANCE §2).

## 3. Bottlenecks to design for

| Bottleneck                        | Where        | Why it matters                                 | Mitigation                                                    |
| --------------------------------- | ------------ | ---------------------------------------------- | ------------------------------------------------------------- |
| Capacity race on course offerings | Registration | Over-enrolment under concurrency (CORE §4)     | Row lock or conditional update plus unique constraint         |
| Concurrent attendance writes      | Class change | Many rows per session                          | Bulk upsert with bounded batch; unique key; short transaction |
| Result runs                       | Calculation  | Large input, CPU-bound                         | Async worker; immutable input snapshot; batched reads         |
| Callback bursts                   | Payments     | Duplicates and out-of-order                    | Persist receipt first; dedupe key; async processing           |
| Export queries                    | Reporting    | Scans large tables                             | Bounded, indexed, asynchronous; row caps                      |
| Connection exhaustion             | Database     | RLS needs transaction-scoped context per query | Pooler; short transactions; connection limits per service     |
| Policy predicate cost             | RLS          | Added predicate on every query                 | Leading `tenant_id` indexes; EXPLAIN checks                   |
| Noisy neighbour                   | Shared DB    | One large tenant slows others                  | Per-tenant concurrency and rate limits; queue fairness        |
| Hot aggregates                    | Dashboards   | Recomputed on each view                        | Read model with version key                                   |

## 4. Database strategy

Source principles (PERFORMANCE §4; DATABASE §6):

- Measure before adding indexes. Use `EXPLAIN (ANALYZE, BUFFERS)` on representative queries and record the plan in the PR.
- Start with the documented index set in DATABASE §6, then remove unused indexes based on statistics.
- Keep transactions short. No network calls inside a transaction.
- Use batch inserts for controlled imports (staging tables are preferred; see the import flow in DATA-FLOW-DIAGRAMS §7 and `05` §7).
- Read replicas only for stale-tolerant reads (for example reports). Not for enrolment, payment or result reads that must be current.
- Partition large append-only tables **only** after measured need (for example attendance records at very large scale). Not in P0.
- Archive old operational data under the retention policy (`06` and `04` §3).
- Slow-query logging enabled in staging and production with a threshold to be defined.

Connection pooling: a pool sized per service and per environment. The pooler mode must support transaction-local tenant context (`04` §9 item 2). The pool size and timeouts are configuration, not code.

## 5. Caching strategy

Source (PERFORMANCE §5):

**Candidate cache:** tenant configuration, permission metadata (short TTL, invalidated on change), course catalogue, dashboard aggregates, reference data.

**Must not cache:** payment state as authoritative truth; mutable exam marks without safe versioning and invalidation; sensitive records under keys without tenant and user scope.

Consistency rules (required before any cache is introduced, per the brief):

| Cached item          | TTL                                | Invalidation                             | Consistency expectation                                                                                                        | Failure behaviour                                                                                        |
| -------------------- | ---------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| Tenant configuration | Minutes                            | On config write, version bump            | Eventually consistent within TTL; writes take effect immediately for the writer                                                | Cache miss reads database                                                                                |
| Permission metadata  | Short, e.g. 1–5 minutes (proposed) | On role change, plus session revocation  | Changes to permissions must be effective for new requests within the TTL; security-critical revocations invalidate immediately | Miss reads database; if the cache is down, reads database (no fail-open to stale permissions beyond TTL) |
| Course catalogue     | Hours                              | On course write                          | Eventual; stale catalogue is acceptable for browsing, never for registration validation                                        | Miss reads database                                                                                      |
| Dashboard aggregates | Minutes                            | Version key bump on source write, or TTL | Stale by design; label "as of" time                                                                                            | Serve last value with timestamp or recompute                                                             |
| Reference data       | Long                               | Deploy or admin action                   | Eventual                                                                                                                       | Miss reads database                                                                                      |

Key format: `tenant:{tenantId}:...` (PERFORMANCE §5). Keys containing personal data are forbidden unless scoped to the user as well.

Cache stampede: use single-flight or request coalescing for dashboard keys (recommendation).

## 6. Background processing and queues

From PERFORMANCE §6 and SYSTEM-ARCHITECTURE §6–7:

- **Queues separated by workload and priority.** Suggested set (recommendation): `critical` (payment callbacks, result publication), `default` (notifications, document scan), `bulk` (imports, exports, large calculations), `scheduled` (reconciliation, retention).
- **Bounded retries** with exponential backoff and jitter. Maximum attempts per class, defined in code and documented.
- **Dead-letter queue** and an operator replay process with audit (PERFORMANCE §6).
- **Idempotent consumers.** Use `processed_events` keyed by consumer name and event id. Recommendation: add `tenant_id` to that table (see `10` gap G-04, S-05 in `02`).
- **Per-tenant concurrency limits** so one tenant's import does not starve others.
- **Job timeout and maximum payload size.** Large data goes to object storage; the queue carries references only.
- **Metrics:** queue age, depth, failure, retry counts.
- **Transactional outbox:** events are written with the business change. Publishing is at least once; consumers must handle duplicates (SYSTEM-ARCHITECTURE §7).

Consistency: the outbox guarantees a published event matches a committed change. It does not guarantee ordering across aggregates. Consumers that need order use the aggregate version.

## 7. Scalability approach

- **Horizontal API scaling:** stateless API tasks behind a load balancer. Sessions are server-side or in signed cookies, never in local process memory.
- **Worker scaling** independent of API scaling, on queue depth or age.
- **Database scaling:** start with a single primary plus a standby (Multi-AZ). Add read replicas for specific stale-tolerant reports only. Vertical scaling first; sharding is out of scope.
- **Storage:** S3 scales independently; key design avoids hot prefixes (opaque ids).
- **CDN:** static web assets and public branding only. Authenticated responses are not cached at the edge.
- **Rate limits and quotas** per tenant to protect shared capacity (SECURITY threat T8; subscription entitlements).
- **Feature flags** for staged rollout of heavy features (for example result publication for one tenant first).

No microservice split is proposed (ADR-006). Extraction triggers are in `03` §1.

## 8. Observability

Source PERFORMANCE §7:

- Structured JSON logs with correlation id; tenant id only where necessary; no personal data in telemetry.
- Metrics: request rate, latency, errors; DB saturation and connection use; queue age and depth.
- Business metrics: admission funnel, attendance submission timeliness, payment processing failures, result processing time (PRD §11).
- Traces across API, database and workers.
- Alerts: SLO burn, DB saturation, queue age, failed payment processing, webhook verification anomalies, backup failures, tenant-isolation security events, certificate and secret expiry.

Tooling in source: OpenTelemetry, CloudWatch, Sentry (TECHNOLOGY-STACK). Alert routing and on-call are **not defined**.

## 9. Performance test strategy

Source PERFORMANCE §3: k6 is the named tool.

| Scenario                                  | Target metrics                                               | Pass criteria                                                | Phase                 |
| ----------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------ | --------------------- |
| Student dashboard peak                    | p50, p95, p99, error rate                                    | Meets §2 targets at agreed concurrency                       | 6, 9                  |
| Concurrent attendance at class change     | p95 write latency, duplicate rows (must be zero), lock waits | No duplicates; p95 within target                             | 3 (with timetable), 9 |
| Admission deadline burst                  | Submit latency, queue lag                                    | No lost submissions; scan lag within SLA                     | 2, 9                  |
| Fee payment initiation and callback burst | Duplicate postings (must be zero), reconciliation            | Zero duplicate journals; all callbacks recorded              | 5, 9                  |
| Result publication                        | Calculation time, publication latency                        | Deterministic result hash; completes within agreed window    | 4, 9                  |
| Bulk import and export                    | Rows per second, memory, row errors                          | No memory growth beyond limit; reconciliation report correct | 2, 9                  |
| Multi-tenant mixed workload               | Per-tenant latency, fairness                                 | One tenant's job does not exceed agreed impact on others     | 9                     |
| Queue backlog and recovery                | Time to drain, retry storm behaviour                         | Drains within agreed time                                    | 9                     |
| Database failover                         | Error window, reconnect time                                 | Within RTO and error budget                                  | 9                     |
| Large report                              | Time to first byte of export, memory                         | Async, bounded, links expire                                 | 6, 9                  |

Test data: synthetic, sized to representative distributions (PERFORMANCE §3; TESTING §9). Capture `EXPLAIN (ANALYZE, BUFFERS)` for the slowest queries.

Results are recorded with commit hash, environment, dataset size, tool version and raw output. Performance claims without these are not accepted.

## 10. Open performance decisions

| ID      | Decision                                                   | Approval                      |
| ------- | ---------------------------------------------------------- | ----------------------------- |
| PERF-D1 | Expected tenant count and per-tenant size for year one     | Product owner                 |
| PERF-D2 | Availability target and maintenance window in contracts    | Product owner                 |
| PERF-D3 | Queue latency SLA per job class                            | Product owner, technical lead |
| PERF-D4 | Whether read replicas are used in P0                       | Technical lead                |
| PERF-D5 | Whether Redis cache is needed in P0 or only from prompt 10 | Technical lead                |
