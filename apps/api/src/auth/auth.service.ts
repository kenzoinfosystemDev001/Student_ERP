import { createHash, randomBytes } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { withTenantTransaction } from "@erp/database";
import * as client from "openid-client";
import type { Pool, PoolClient } from "pg";
import { AUTH_SETTINGS, DATABASE_POOL, WEB_URL } from "../database.js";
import {
  LOGIN_REQUEST_LIFETIME_SECONDS,
  SESSION_LIFETIME_SECONDS,
  type AuthSettings,
} from "./auth-settings.js";

/**
 * Sign-in with a managed OpenID Connect provider (ADR-004). The API runs the authorization code
 * flow with PKCE, a state value and a nonce. It never sees a password.
 *
 * Only tokens are stored, as SHA-256 hashes. A verified provider identity is linked to an
 * invitation inside the database (erp_private.link_login_identity). The tenant comes from the
 * Host header, so a login started on one institution cannot finish on another.
 */

export interface Principal {
  readonly tenantId: string;
  readonly membershipId: string;
  readonly userId: string;
  readonly email: string;
  readonly displayName: string;
  readonly permissions: ReadonlySet<string>;
}

/** Sign-in is not configured on this server. */
export class SignInUnavailableError extends Error {
  constructor() {
    super("sign-in is not configured");
    this.name = "SignInUnavailableError";
  }
}

/**
 * Any failed step of sign-in. The reason is a fixed code for the server log. It is never shown to
 * the user and never contains tokens or identity values.
 */
export class SignInFailedError extends Error {
  constructor(readonly reason: string) {
    super("sign-in failed");
    this.name = "SignInFailedError";
  }
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

interface PendingLogin {
  nonce: string;
  code_verifier: string;
}

@Injectable()
export class AuthService {
  private discovered: Promise<client.Configuration> | undefined;

  constructor(
    @Inject(DATABASE_POOL) private readonly pool: Pool,
    @Inject(AUTH_SETTINGS) private readonly settings: AuthSettings | null,
    @Inject(WEB_URL) readonly webUrl: string,
  ) {}

  get enabled(): boolean {
    return this.settings !== null;
  }

  get secureCookies(): boolean {
    return this.settings?.apiPublicUrl.startsWith("https://") ?? false;
  }

  private requireSettings(): AuthSettings {
    if (this.settings === null) throw new SignInUnavailableError();
    return this.settings;
  }

  private redirectUri(settings: AuthSettings): string {
    return new URL("/v1/auth/callback", settings.apiPublicUrl).toString();
  }

  /** Discovers the provider once. A failed discovery is retried on the next attempt. */
  private configuration(settings: AuthSettings): Promise<client.Configuration> {
    this.discovered ??= client
      .discovery(
        settings.issuer,
        settings.clientId,
        undefined,
        client.ClientSecretPost(settings.clientSecret),
        settings.issuer.protocol === "http:"
          ? // Test-only: the local identity provider is plain HTTP. Production issuers are HTTPS.
            // eslint-disable-next-line @typescript-eslint/no-deprecated
            { execute: [client.allowInsecureRequests] }
          : undefined,
      )
      .catch((error: unknown) => {
        this.discovered = undefined;
        throw error;
      });
    return this.discovered;
  }

  /** Records a single-use login request and returns the provider's sign-in URL. */
  async startLogin(tenantId: string): Promise<string> {
    const settings = this.requireSettings();
    const verifier = client.randomPKCECodeVerifier();
    const challenge = await client.calculatePKCECodeChallenge(verifier);
    const state = client.randomState();
    const nonce = client.randomNonce();
    const config = await this.configuration(settings);

    const url = client.buildAuthorizationUrl(config, {
      redirect_uri: this.redirectUri(settings),
      scope: "openid email profile",
      response_type: "code",
      code_challenge: challenge,
      code_challenge_method: "S256",
      state,
      nonce,
    });

    await withTenantTransaction(this.pool, tenantId, async (tx) => {
      await tx.query("DELETE FROM auth_login_requests WHERE expires_at <= now()");
      await tx.query(
        `INSERT INTO auth_login_requests (tenant_id, state_hash, nonce, code_verifier, expires_at)
         VALUES ($1, $2, $3, $4, now() + ($5::int * interval '1 second'))`,
        [tenantId, sha256Hex(state), nonce, verifier, LOGIN_REQUEST_LIFETIME_SECONDS],
      );
    });
    return url.toString();
  }

  /**
   * Completes sign-in from the provider's redirect. Returns the raw session token, which the
   * caller stores only in the browser cookie. Throws SignInFailedError for any failed check.
   */
  async finishLogin(tenantId: string, requestTarget: string): Promise<string> {
    const settings = this.requireSettings();
    // The redirect URI must match the one sent at login, so the callback is rebuilt on the public base.
    const callbackUrl = new URL(requestTarget, settings.apiPublicUrl);
    if (callbackUrl.searchParams.has("error")) throw new SignInFailedError("provider_error");

    const state = callbackUrl.searchParams.get("state");
    if (state === null || state.length === 0) throw new SignInFailedError("state_missing");

    const pending = await this.consumeLoginRequest(tenantId, sha256Hex(state));
    if (pending === null) throw new SignInFailedError("state_unknown_or_expired");

    const config = await this.configuration(settings);
    let claims: ReturnType<client.TokenEndpointResponseHelpers["claims"]>;
    try {
      const tokens = await client.authorizationCodeGrant(config, callbackUrl, {
        pkceCodeVerifier: pending.code_verifier,
        expectedState: state,
        expectedNonce: pending.nonce,
      });
      claims = tokens.claims();
    } catch {
      throw new SignInFailedError("token_exchange_failed");
    }

    const subject = claims?.sub;
    const email = claims?.email;
    if (typeof subject !== "string" || subject.length === 0)
      throw new SignInFailedError("subject_missing");
    if (typeof email !== "string" || claims?.email_verified !== true) {
      throw new SignInFailedError("email_not_verified");
    }

    const token = randomBytes(32).toString("base64url");
    const created = await this.createSessionForIdentity(tenantId, email, subject, sha256Hex(token));
    if (!created) throw new SignInFailedError("no_invitation_or_identity_mismatch");
    return token;
  }

  private async consumeLoginRequest(
    tenantId: string,
    stateHash: string,
  ): Promise<PendingLogin | null> {
    return withTenantTransaction(this.pool, tenantId, async (tx) => {
      const result = await tx.query<PendingLogin>(
        `DELETE FROM auth_login_requests
          WHERE state_hash = $1 AND expires_at > now()
          RETURNING nonce, code_verifier`,
        [stateHash],
      );
      return result.rows[0] ?? null;
    });
  }

  /**
   * Links the verified identity to an invitation and stores the session, in one transaction.
   * Returns false when the identity has no invitation here, or is already linked to another.
   */
  private async createSessionForIdentity(
    tenantId: string,
    email: string,
    subject: string,
    tokenHash: string,
  ): Promise<boolean> {
    try {
      return await withTenantTransaction(this.pool, tenantId, async (tx) => {
        const linked = await tx.query<{ user_id: string; membership_id: string }>(
          "SELECT user_id, membership_id FROM erp_private.link_login_identity($1, $2, $3)",
          [tenantId, email, subject],
        );
        const identity = linked.rows[0];
        if (identity === undefined) {
          await this.audit(tx, tenantId, null, "auth.sign_in_denied", "login", null, "denied");
          return false;
        }
        await tx.query(
          `INSERT INTO auth_sessions (tenant_id, membership_id, token_hash, expires_at)
           VALUES ($1, $2, $3, now() + ($4::int * interval '1 second'))`,
          [tenantId, identity.membership_id, tokenHash, SESSION_LIFETIME_SECONDS],
        );
        await this.audit(
          tx,
          tenantId,
          identity.user_id,
          "auth.sign_in",
          "user",
          identity.user_id,
          "success",
        );
        return true;
      });
    } catch (error) {
      // 42501 is raised when a verified identity differs from the one already linked to the
      // account. It is a denial, not a server fault.
      if ((error as { code?: string }).code === "42501") return false;
      throw error;
    }
  }

  /** Resolves a session cookie to its principal and permissions. Null when not signed in. */
  async principalForToken(tenantId: string, token: string): Promise<Principal | null> {
    return withTenantTransaction(this.pool, tenantId, async (tx) => {
      const session = await tx.query<{
        membership_id: string;
        user_id: string;
        email: string;
        display_name: string;
      }>(
        `SELECT m.id AS membership_id, u.id AS user_id, u.email, u.display_name
           FROM auth_sessions s
           JOIN institution_memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
           JOIN users u ON u.id = m.user_id
          WHERE s.token_hash = $1
            AND s.revoked_at IS NULL
            AND s.expires_at > now()
            AND m.status = 'active'
            AND u.status = 'active'`,
        [sha256Hex(token)],
      );
      const row = session.rows[0];
      if (row === undefined) return null;

      const grants = await tx.query<{ permission_code: string }>(
        `SELECT DISTINCT rp.permission_code
           FROM role_assignments ra
           JOIN roles r ON r.tenant_id = ra.tenant_id AND r.id = ra.role_id
           JOIN role_permissions rp ON rp.tenant_id = ra.tenant_id AND rp.role_id = ra.role_id
          WHERE ra.membership_id = $1
            AND ra.scope_type = 'institution'
            AND r.status = 'active'`,
        [row.membership_id],
      );

      return {
        tenantId,
        membershipId: row.membership_id,
        userId: row.user_id,
        email: row.email,
        displayName: row.display_name,
        permissions: new Set(grants.rows.map((grant) => grant.permission_code)),
      };
    });
  }

  /** Revokes the session that the token identifies. Safe to call for an unknown token. */
  async revokeToken(tenantId: string, token: string): Promise<void> {
    await withTenantTransaction(this.pool, tenantId, async (tx) => {
      await tx.query(
        "UPDATE auth_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL",
        [sha256Hex(token)],
      );
    });
  }

  private async audit(
    tx: PoolClient,
    tenantId: string,
    actorUserId: string | null,
    action: string,
    targetType: string,
    targetId: string | null,
    outcome: "success" | "denied",
  ): Promise<void> {
    await tx.query(
      `INSERT INTO institution_audit_events (tenant_id, actor_user_id, action, target_type, target_id, outcome)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [tenantId, actorUserId, action, targetType, targetId, outcome],
    );
  }
}
