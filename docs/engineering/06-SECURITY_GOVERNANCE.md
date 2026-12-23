# 06 — Security Governance

**Date:** 2026-12-23 · **Status:** Architecture-level principles. **Nothing here is verified by testing; the repository has no running system.** · **Derived from:** SECURITY-PRIVACY.md; DATA-FLOW-DIAGRAMS §8; PERFORMANCE-OPERATIONS §7–9; TESTING §2.

Security claims in this document are **requirements and design**, not results. Each control lists how it will be verified. A control counts as verified only when its test has run and its output is recorded (AI-GUIDELINES §12).

---

## 1. Security objectives

Confidentiality, integrity, availability, tenant isolation, accountability and recoverability (SECURITY §1). Verification framework: OWASP ASVS (SECURITY §1). The ASVS level to target is **not stated** in the source; recommendation: Level 2 for general and Level 3 for finance and admin (pending approval).

## 2. Authentication

| Principle                                                              | Source                               | Verification                                               |
| ---------------------------------------------------------------------- | ------------------------------------ | ---------------------------------------------------------- |
| OIDC Authorization Code flow with PKCE for browser and mobile          | SECURITY §2                          | Integration test against the chosen provider's test tenant |
| MFA required for privileged roles; institution policy for others       | SECURITY §2; FEATURE "MFA"           | Test: privileged login without second factor is refused    |
| Browser session in `HttpOnly`, `Secure`, `SameSite` cookies            | SECURITY §2                          | Header inspection test                                     |
| Session rotation on login, and revocation on credential or role change | SECURITY §2                          | Test: old session id rejected after role change            |
| Rate limits and suspicious-login detection                             | SECURITY §2; FEATURE "Login history" | Load test of login endpoint; alert test                    |
| Login history, session revocation, security events                     | FEATURE "Identity and access"        | Read-after-write test                                      |
| Tokens, passwords and secrets never logged                             | SECURITY §2                          | Log scanning test on test run output                       |
| Password recovery                                                      | FEATURE "Identity and access"        | Provider-managed; configuration review                     |

**Principle:** do not invent an authentication protocol (ADR-004). The application stores the profile and tenant memberships, not credentials, unless the chosen provider requires otherwise (decision pending, G-01).

**Pre-tenant login path:** see `04` §9 item 4. This path is a security-sensitive design item with an isolation test (ISO-06 and the lookup function tests).

## 3. Authorisation

- **RBAC** for job functions (roles → permissions).
- **ABAC** for constraints: tenant, campus, department, programme, ownership, resource state (SECURITY §3).
- **Default deny.** Unknown permission means refusal.
- **Checked on every server request and every background job** (SECURITY §3).
- **IDOR prevention:** resource lookup includes the tenant and the scope predicate in the same query. A missing resource and a forbidden resource return the same response (`404`).
- **Frontend checks** only shape the interface (brief §8.5).
- **Platform support access:** explicit approval, time-bound, audited (SECURITY §3; `04` §12).

Authorisation test matrix (to be built with prompt 03):

| Actor                            | Action                          | Expected                                       |
| -------------------------------- | ------------------------------- | ---------------------------------------------- |
| Faculty not assigned to offering | Mark attendance                 | Refused                                        |
| Registrar, campus A              | Edit student on campus B        | Refused                                        |
| Student                          | Read another student's result   | Refused                                        |
| Parent with revoked access       | Read child's attendance         | Refused                                        |
| Auditor                          | Modify any record               | Refused                                        |
| Finance officer                  | Approve own refund request      | Refused (separation of duties, recommendation) |
| Examination officer              | Publish result without approval | Refused                                        |

## 4. Data protection

| Area                 | Requirement                                                                     | Source                   |
| -------------------- | ------------------------------------------------------------------------------- | ------------------------ |
| In transit           | TLS everywhere outside local development                                        | SECURITY §5; API §1      |
| At rest              | Encryption for database, object storage and backups; KMS keys where appropriate | SECURITY §5              |
| Secrets              | Secrets Manager; rotation process to be defined                                 | SECURITY §5              |
| Classification       | Data classes defined in §5 below                                                | Recommendation           |
| Minimisation         | Collect only required fields; mask in logs and support tools                    | SECURITY §5              |
| Retention            | Schedule per data class; legal holds                                            | SECURITY §5; DATABASE §8 |
| Encryption keys      | Per-tenant keys are an option; not required in P0 (recommendation)              | —                        |
| Processor agreements | Data processing agreements with vendors                                         | SECURITY §5              |

### 4.1 Sensitive data categories

| Class                       | Examples                                                                                                                        | Handling                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| C4 — restricted             | Identity document numbers, bank account numbers, payment credentials (none stored), health or disciplinary information if added | Encrypted field, field-level access, access audit; not in exports by default |
| C3 — confidential personal  | Name, date of birth, contact details, guardian details, address                                                                 | Tenant and scope-restricted; masked in logs and support views                |
| C3 — academic and financial | Marks, results, attendance, invoices, payments, ledger                                                                          | Immutable where specified; access by scope; audited on export                |
| C2 — internal               | Staff directory, timetables, room data                                                                                          | Tenant-restricted                                                            |
| C1 — public                 | Institution name, branding, public verification of certificates                                                                 | Public only when the institution approves                                    |

The categories are a recommendation to be confirmed by legal review. The source names the categories but does not define classes (SECURITY §5 "Data classification and minimisation").

## 5. Files and documents

From SECURITY §7 and CORE §9:

1. Allowlist extensions **and** MIME types; verify file signatures (magic bytes), not extension alone.
2. Enforce size limits per upload type; rate-limit uploads.
3. **Quarantine** on arrival; no access until scan passes. Quarantined files are unavailable (DOCUMENTS invariant).
4. Opaque object keys; no path traversal (SECURITY §7).
5. Never render untrusted HTML or SVG inline; serve with `Content-Disposition: attachment` where relevant (recommendation).
6. Short-lived signed URLs issued only after authorisation.
7. Record checksum and uploader.
8. OCR output is untrusted until a human reviews it (CORE §9).
9. Download of sensitive records is audited (SECURITY §7).

Verification: upload tests with a renamed executable, a polyglot file, an oversized file and an SVG with script; scan test with the EICAR test string on the scan adapter.

## 6. Web application controls

| Control          | Requirement                                                                                     | Verification                                                     |
| ---------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| CSRF             | Anti-CSRF token or `SameSite` plus origin check on state-changing requests                      | Test: cross-origin POST refused                                  |
| XSS              | Output encoding by default in React; no `dangerouslySetInnerHTML` without sanitiser review; CSP | Test: script injection in a name field stored and rendered inert |
| CSP              | Strict policy, no inline script except nonced                                                   | Header test                                                      |
| SQL injection    | Parameterised queries only; raw SQL reviewed (TECH §Standards)                                  | Static lint rule plus injection test cases                       |
| Input validation | Boundary schema validation (`05` §5)                                                            | Contract tests                                                   |
| Output           | DTO mapping; no internal fields                                                                 | Contract tests                                                   |
| Clickjacking     | `frame-ancestors` restriction                                                                   | Header test                                                      |
| Security headers | HSTS, `X-Content-Type-Options`, `Referrer-Policy`                                               | Header test                                                      |

## 7. Audit logging

SECURITY §6 defines the fields. Additional rules:

- Audit rows are written in the same transaction as the change.
- Application roles have INSERT and SELECT only on audit tables; UPDATE and DELETE are revoked and tested (`05` §7).
- Audit access is itself audited for sensitive views (recommendation).
- Before and after values are redacted for restricted fields.
- Audit retention is defined by legal review; not less than the longest retention of the related records (recommendation).
- A control that turns off logging of the system's own actions is forbidden (permission policy).

## 8. Threat model

Scope: multi-tenant educational SaaS. Likelihood and impact are qualitative; the source gives no scoring method. Recommendation: use the rating below until a formal model is agreed.

| #   | Threat                              | Attack path (example)                                           | Impact   | Likelihood                       | Mitigation                                                                                                | Verification                                 |
| --- | ----------------------------------- | --------------------------------------------------------------- | -------- | -------------------------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| T1  | Cross-tenant data access            | Change `studentId` in URL to one from another tenant            | Critical | High if IDOR present             | Scoped queries, RLS, composite FKs, ISO suite                                                             | ISO-01..03, ISO-05                           |
| T2  | Privilege escalation                | Membership role changed by a user without `roles.assign`        | Critical | Medium                           | Default deny; role change requires permission and audit; second approver for admin roles (recommendation) | Authorisation matrix test                    |
| T3  | IDOR in documents, reports, exports | Guess a document id                                             | High     | Medium                           | Authorisation per object; opaque ids; signed URLs                                                         | ISO-09, ISO-12                               |
| T4  | Account takeover                    | Credential stuffing, phished session                            | Critical | Medium                           | MFA for privileged roles; rate limits; session revocation; anomaly alerts                                 | Login test; alert test                       |
| T5  | Malicious file upload               | Executable disguised as PDF; script in SVG                      | High     | Medium                           | Signature check, quarantine, scan, attachment disposition                                                 | Upload test set (§5)                         |
| T6  | Payment manipulation                | Client posts `status=paid`; forged webhook                      | Critical | Medium                           | Server verifies provider; webhook signature; never trust redirect                                         | Webhook tests (signature, replay, duplicate) |
| T7  | Unauthorised result modification    | Faculty edits marks after lock; examiner edits published result | Critical | Medium                           | Lock state; moderation audit; immutable publications                                                      | Result state tests                           |
| T8  | API abuse                           | Scraping student directory; brute force                         | High     | High                             | Rate limits per user and tenant; pagination limits; anomaly detection                                     | Load and abuse test                          |
| T9  | Data exfiltration                   | Bulk export by a compromised account                            | High     | Medium                           | Export scope; export audit; row caps; expiring links; alert on large exports                              | Export test with cap                         |
| T10 | Insider misuse                      | Staff views records without business need                       | High     | Medium                           | Least privilege; access logs; support grants with expiry                                                  | Audit review test                            |
| T11 | Queue data leakage                  | Job runs with another tenant's context                          | Critical | Low–medium                       | Tenant re-validation in worker                                                                            | ISO-10                                       |
| T12 | Duplicate posting                   | Retried webhook creates second journal                          | Critical | High without controls            | Unique provider reference; idempotency; single transaction                                                | Duplicate-webhook test                       |
| T13 | Secret leakage                      | `.env` committed; key printed in logs                           | Critical | Medium (no `.gitignore` present) | `.gitignore`, secret scanning, log redaction                                                              | Secret scan in CI                            |
| T14 | AI prompt injection                 | Document text instructs assistant to reveal other students      | High     | Medium when AI is added          | Retrieved content untrusted; tool allowlist; tenant-scoped retrieval; no PII to unapproved provider       | AI red-team cases before enablement          |
| T15 | Backup compromise                   | Snapshot copied to an unprotected account                       | Critical | Low                              | Encryption; separate access; restore drills                                                               | Backup access review                         |
| T16 | Resource exhaustion                 | Bulk import of millions of rows                                 | Medium   | Medium                           | Size limits; async jobs; per-tenant concurrency                                                           | Load test                                    |
| T17 | Support-tool misuse                 | Support view shows full identity numbers                        | High     | Medium                           | Masked views; grants with expiry                                                                          | Masking test                                 |

## 9. India privacy and education compliance

The source names these frameworks. **This document does not assert compliance with any of them.** Legal review is required (SECURITY §9; release gate in §10).

- **DPDP Act and Rules:** privacy notices and purpose mapping; consent records where consent is the basis; data-principal request handling; grievance contact; retention and deletion; processor governance; breach response; children's data safeguards where applicable. Commencement dates vary by provision and must be tracked in a legal applicability register (SECURITY §9).
- **Institutional contracts and regulators:** UGC, AICTE and university requirements. Not analysed in the source; for institutional legal review.
- **Accessibility:** WCAG 2.2 AA is the target (PRD §10); legal applicability for institutions to be confirmed.
- **Education ecosystem (ABC, APAAR, NAD):** requires institutional authorisation, onboarding and approved interfaces. No promise of integration.

Engineering capabilities required (to build when the owning prompt needs them; tables missing today):

| Capability                        | Owning prompt                  | Table or mechanism missing          |
| --------------------------------- | ------------------------------ | ----------------------------------- |
| Consent records                   | 03 or 04                       | `consent_records`                   |
| Data-principal requests           | 11 (or earlier if P0 requires) | `privacy_requests`                  |
| Retention schedule and legal hold | 11                             | `retention_policies`, `legal_holds` |
| Breach response runbook           | 11                             | Document, not code                  |
| Processor register                | Documentation                  | Register document                   |

## 10. Security release gate

From SECURITY §10, mapped to prompts:

| Gate                                                                    | Prompt                            | Evidence required |
| ----------------------------------------------------------------------- | --------------------------------- | ----------------- |
| No unresolved critical or high vulnerability without approved exception | 11                                | Scanner report    |
| Tenant isolation tests pass                                             | 02 onward, mandatory each release | ISO suite results |
| MFA and privileged access controls verified                             | 03                                | Test results      |
| Secret and sensitive data scans pass                                    | 02 onward                         | Scanner output    |
| Backup restore test passes                                              | 11                                | Restore report    |
| Webhook signature and replay tests pass                                 | 07                                | Test output       |
| Incident response contacts and runbooks exist                           | 11                                | Document links    |

## 11. Secrets management

- Local: `.env` files, git-ignored. `.env.example` lists names only.
- Staging and production: Secrets Manager; the ECS task role reads only its own environment's secrets.
- Rotation: schedule and procedure **not defined** in source; required before production (`08` §4).
- Logs and error messages never print secret values; the config loader prints names only.
- A leaked secret is treated as an incident: rotate, revoke, review access logs, record in the incident log.
- Repository currently has no `.gitignore` (S-01). This must be fixed before any code is committed.

## 12. Incident response

- Severity levels from PERFORMANCE §9: SEV-1 to SEV-4. A confirmed cross-tenant exposure is SEV-1 by definition.
- Lifecycle: detect → triage → contain → recover → communicate → preserve evidence → postmortem → corrective actions (PERFORMANCE §9).
- Named incident roles and contacts are **not defined** in the repository. Required before production.
- Evidence preservation: logs and audit rows are not deleted during an incident; snapshots are taken before containment changes.

## 13. Security testing

| Type                           | Tool (suggested in source)                         | Frequency               | Gate                                           |
| ------------------------------ | -------------------------------------------------- | ----------------------- | ---------------------------------------------- |
| Static analysis and lint rules | ESLint with security plugin (recommendation)       | Every PR                | Blocks merge                                   |
| Dependency scanning            | GitHub Dependabot or equivalent (TECHNOLOGY-STACK) | Continuous              | High or critical blocks release                |
| Secret scanning                | Repository secret scanner (recommendation)         | Every PR                | Blocks merge                                   |
| Tenant isolation suite         | Project tests (`04` §13)                           | Every PR                | Blocks merge                                   |
| Authorisation matrix tests     | Integration tests                                  | Every PR                | Blocks merge                                   |
| Upload and webhook tests       | Integration tests                                  | Every PR touching these | Blocks merge                                   |
| DAST                           | OWASP ZAP (TESTING §1)                             | Before each release     | Reviewed; high findings block                  |
| Penetration test               | External                                           | Before pilot launch     | Recommended; scope and vendor pending approval |
| Container scan                 | Scanner in CI (recommendation)                     | Every image build       | High blocks release                            |

## 14. Open security decisions

| ID     | Decision                                   | Approval    |
| ------ | ------------------------------------------ | ----------- |
| SEC-D1 | OIDC provider and MFA policy               | Yes         |
| SEC-D2 | ASVS target level                          | Yes         |
| SEC-D3 | Data classes and retention                 | Yes (legal) |
| SEC-D4 | Support-grant approval workflow            | Yes         |
| SEC-D5 | Encryption key model: shared or per-tenant | Yes         |
| SEC-D6 | Penetration-test vendor and timing         | Yes         |
