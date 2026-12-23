# Prompt 03 — Progress Report

Status: **partial.** Stages 1 and 2 are complete. Stages 3 to 11 are not started. This file records what is true; it is not the final execution report.

## Decision in force

Option C (owner, 2026-12-23): provider-independent identity and authorization now; login credentials wait for an identity provider (G-01). See `PROMPT_03_PRE_IMPLEMENTATION_AUDIT.md` §8.

## Stage status

| Stage | Scope                                                      | Status                               | Evidence                                                                                                                                          |
| ----- | ---------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Repository and security audit                              | Complete                             | `PROMPT_03_PRE_IMPLEMENTATION_AUDIT.md`                                                                                                           |
| 2     | Identity schema and migrations                             | Complete                             | Migration `0003_identity_and_authorization.sql`; `packages/database/tests/identity.test.ts` (28 passing); mutation check caught a weakened policy |
| 3     | Authentication engine (login, logout, sessions, reset)     | **Blocked**                          | Needs the identity provider decision (G-01)                                                                                                       |
| 4     | Tenant-aware authorization on API requests                 | Not started                          |                                                                                                                                                   |
| 5     | RBAC and permission engine (code registry, checks, scopes) | Not started                          | Database tables exist; no code checks yet                                                                                                         |
| 6     | Institution administration APIs                            | Not started                          |                                                                                                                                                   |
| 7     | Platform administration                                    | Not started                          |                                                                                                                                                   |
| 8     | Frontend (auth screens, admin dashboards)                  | Not started                          |                                                                                                                                                   |
| 9     | Audit and MFA                                              | Partly: institution audit table only | MFA needs Stage 3                                                                                                                                 |
| 10    | Automated verification across all areas                    | Partly: database identity tests only |                                                                                                                                                   |
| 11    | Documentation and release assessment                       | Partly                               | This file                                                                                                                                         |

## Verification run for Stage 2

- Database suite: 75 passing (7 config and 47 + 28 database; API suite 11 passing separately).
- Format, lint, typecheck, build: pass.

## Not yet written (from the Prompt 03 document list)

`AUTHENTICATION_ARCHITECTURE.md`, `AUTHENTICATION_API_REFERENCE.md`, `RBAC_AND_PERMISSION_MODEL.md`, `TENANT_AWARE_AUTHORIZATION.md`, `INSTITUTION_ADMINISTRATION.md`, `PLATFORM_ADMINISTRATION.md`, `SESSION_AND_TOKEN_SECURITY.md`, `MFA_AND_ENTERPRISE_SSO_READINESS.md`, `SECURITY_AUDIT_LOGGING.md`, `AUTHORIZATION_TESTING_STRATEGY.md`. These describe behaviour that does not exist yet, so they are deferred until the matching stage is built.

## Blockers and open decisions

1. Identity provider (G-01). Blocks Stage 3 and any credential flow.
2. Support-access workflow (ADR-013). Blocks platform support access in Stage 7.
3. Whether the database password pasted into chat earlier has been rotated.

## Prompt 04 readiness

Not assessed. Prompt 03 is incomplete (no authentication, no authorization on API routes), so Prompt 04 must not start on it yet.
