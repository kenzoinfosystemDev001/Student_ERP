# Prompt 04 — Dependency Audit (Stage 1)

Date: 2026-12-23 · Branch: `docs/engineering-governance` · Base commit: `2d57f40`

## Result

**BLOCKED.** Prompt 04 requires authenticated, membership-checked, permission-enforced backend access. None of that exists yet. Prompt 04 §2 says to stop and report when a dependency is missing. This audit does not start Stages 2 to 15.

## Dependency verification

| Prompt 04 requirement (§2)                      | Found in repository                                                                                                 | Status                                         |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Authentication works against the backend        | No login, logout, session or token code. No password, provider or session tables.                                   | **Missing**                                    |
| Institution membership is enforced              | Membership tables exist (migration 0003). No code checks them on any request.                                       | **Missing (data only)**                        |
| Trusted tenant context                          | Host-based resolution (`TenantGuard`) and transaction context. Tested.                                              | Present, but public (no user is authenticated) |
| RBAC and permissions enforced on the backend    | Role and permission tables exist. No permission registry or checks in code. Every API route is unprotected.         | **Missing**                                    |
| Institution, campus and department foundations  | Tables exist (`campuses`, `departments`, `academic_years`) with tenant isolation tests. Read-only API for campuses. | Present                                        |
| Database migrations operational                 | Migrations 0001 to 0003 apply cleanly. Migration runner tested.                                                     | Present                                        |
| Existing audit logging reusable                 | `institution_audit_events` (append-only, tenant-scoped) exists. Nothing writes to it yet.                           | Present, unused                                |
| Frontend communicates with the backend securely | Server-side calls only, with the page's Host. No user session, so nothing authenticated.                            | Partial                                        |

Route inventory (`apps/api`): `GET /health`, `GET /ready`, `GET /v1/tenant`, `GET /v1/campuses`. All four are public. No write endpoints exist.

## Prompt 03 status

- Stage 1 (audit) and Stage 2 (identity data model) are complete.
- Stages 3 to 11 are not started. Stage 3 (authentication) is blocked by the identity provider decision (G-01).
- No `PROMPT_03_EXECUTION_REPORT.md` exists. Prompt 03's own readiness rule was not met, so Prompt 04 cannot rely on it.

## Blockers

1. **Authentication (Prompt 03 Stage 3).** Blocked on G-01. Prompt 04 needs at least staff login, sessions and logout.
2. **Authorization on routes (Prompt 03 Stages 4 and 5).** Not built. Without it, admissions and student data would be readable by anyone who can reach a host.
3. **Applicant identity (Prompt 04 §5.4).** Applicants need their own registration, email verification and login, separate from staff identity. This is a second authentication design decision, not covered by G-01 alone.
4. **Payment provider (Prompt 04 §7).** No provider is configured. The prompt asks to keep real processing disabled until configuration exists. This is not a blocker for the rest of the work.
5. **Object storage for documents (Prompt 04 §6.3).** No storage strategy is recorded in the repository. Needs a decision.

## Decisions needed before Stage 2

1. Identity provider (G-01), which also covers staff login.
2. Applicant authentication method: provider-managed, one-time code by email or mobile, or password.
3. Document storage: provider and bucket policy, including private access and malware scanning.
4. Confirm whether the admission workflow may begin with read and draft functions only, before the permission engine is complete. This would reduce scope, but the write endpoints would still need authorization before release.

## Recommendation

Finish Prompt 03 Stages 3 to 5 first, or at least the authentication and route-authorization parts. Prompt 04 should then begin with Stage 2 (domain design), which does not depend on those decisions.

Prompt 04 readiness: **BLOCKED**.
