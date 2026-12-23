# Security, Privacy and Compliance Baseline

## 1. Security objectives

Confidentiality, integrity, availability, tenant isolation, accountability and recoverability.

Use OWASP ASVS as a verification framework and maintain a threat model updated when major modules or integrations change.

## 2. Authentication

- Use OIDC Authorization Code Flow with PKCE for browser/mobile clients.
- Require MFA for privileged roles; support institution policy for others.
- Use secure, HttpOnly, SameSite cookies for browser sessions where applicable.
- Rotate/revoke sessions on credential or role changes.
- Apply rate limits and suspicious-login detection.
- Never log access tokens, refresh tokens, passwords or secrets.

## 3. Authorization

- RBAC defines broad job permissions.
- ABAC constrains access by tenant, campus, department, programme, ownership and resource state.
- Default deny.
- Check authorization on every server-side request and background job.
- Prevent IDOR by verifying resource ownership and scope.
- Platform support access must be explicitly approved, time-bound and audited.

## 4. Tenant isolation

- Derive tenant context from authenticated membership.
- Use tenant_id on tenant-owned tables.
- Use composite tenant-safe foreign keys.
- Apply PostgreSQL RLS as defence in depth.
- Set tenant context transaction-locally with pooled connections.
- Include tenant in cache keys, object paths, queue payloads and search indexes.
- Test API, DB, cache, storage, reports, exports and asynchronous jobs.
- Never run privileged database connections for ordinary application requests unless policies are correctly forced and tested.

## 5. Data protection

- TLS in transit and encryption at rest.
- KMS-managed encryption keys where appropriate.
- Secrets Manager for credentials.
- Private object storage and short-lived signed URLs.
- Data classification and minimization.
- Mask sensitive fields in logs and support tooling.
- Retention schedules and legal holds.
- Secure deletion/anonymization workflow where legally permitted.
- Data processing agreements with vendors.

## 6. Audit events

Record:
- Actor and membership.
- Tenant and scope.
- Action and resource.
- Timestamp and correlation ID.
- Before/after values for sensitive changes, with redaction.
- Reason / approval reference where required.
- Source channel and relevant provider reference.

Audit logs should be append-only to application roles, access-controlled and monitored. Avoid storing excessive personal data in metadata.

## 7. File security

- Allowlist extensions and MIME types.
- Verify file signatures.
- Enforce upload size and rate limits.
- Quarantine and scan before availability.
- Use opaque object keys.
- Prevent path traversal.
- Do not render active untrusted HTML.
- Audit downloads of sensitive records.

## 8. Threat model

| Threat | Control |
|---|---|
| Cross-tenant IDOR | Scoped authorization, RLS, composite FKs, tests |
| Credential theft | MFA, OIDC, secure sessions, anomaly alerts |
| SQL injection | Parameterized ORM/raw SQL and validation |
| XSS / CSRF | Output encoding, CSP, CSRF protections |
| Webhook spoofing | Signature verification, replay defence |
| Duplicate payment | Idempotency and unique provider reference |
| File malware | Quarantine and scanning |
| Privileged misuse | Least privilege, approval, audit |
| Queue data leakage | Tenant-scoped payloads and consumer authorization |
| Resource exhaustion | Rate limits, quotas, timeouts and queue controls |
| AI prompt injection | Treat retrieved content as untrusted; tool allowlists |
| Backup compromise | Encryption, separate access and restore drills |

## 9. India privacy and education ecosystem

Plan for applicable Indian privacy and education requirements, including the DPDP Act and Rules, institutional contracts, applicable UGC/AICTE/university requirements and relevant accessibility obligations. Obtain qualified legal/compliance review before launch.

Build capabilities for:
- Clear privacy notices and purpose mapping.
- Consent records where consent is the applicable basis.
- Data principal request handling.
- Grievance and contact workflows.
- Retention and deletion.
- Processor/vendor governance.
- Breach response.
- Children's data safeguards where applicable.
- Access and change evidence.

Do not assume every DPDP provision has the same commencement date. Maintain a legal commencement and applicability register.

ABC / APAAR / NAD integrations require institution authorization, applicable onboarding, approved interfaces and data governance. Do not promise integration solely because the ERP has an adapter.

## 10. Security release gate

- No unresolved critical/high vulnerabilities without formally approved exception.
- Tenant isolation tests pass.
- MFA and privileged access controls verified.
- Secrets and sensitive data scans pass.
- Backup restore test passes.
- Webhook signature and replay tests pass.
- Incident response contacts and runbooks exist.
