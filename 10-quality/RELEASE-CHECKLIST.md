# Production Release Checklist

## Before deployment
- Confirm approved release commit and change log.
- Review open critical/high vulnerabilities.
- Confirm database backup and restore point.
- Test migrations against staging copy.
- Verify secrets and environment configuration.
- Confirm provider credentials and webhook URLs.
- Confirm feature flags and tenant entitlements.
- Confirm rollback and forward-fix plan.

## Deployment
- Deploy backward-compatible migrations.
- Deploy API and worker versions.
- Deploy web application.
- Verify health/readiness endpoints.
- Run smoke tests.
- Verify queue consumers and scheduled jobs.
- Verify tenant-scoped login and core workflows.

## After deployment
- Monitor latency, errors, database and queue.
- Verify payment webhook processing.
- Verify notification delivery.
- Verify audit events.
- Check critical dashboards.
- Confirm no unexpected data migration errors.
- Communicate release status to institution.

## Rollback triggers
- Cross-tenant data exposure.
- Financial posting corruption or duplicate posting.
- Published result integrity issue.
- Sustained severe availability or error-rate degradation.
- Migration incompatibility or data loss.

Rollback must preserve data integrity. Some database changes require a forward fix rather than a binary rollback.
