import { createHash, randomBytes, randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { SYSTEM_ROLES, createPool, withTenantTransaction } from "@erp/database";
import { parseEnv, type AppEnv } from "@erp/config";
import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import pg from "pg";
import type { AuthSettings } from "../src/auth/auth-settings.js";

/**
 * Test support. The identity provider below is a local stand-in that speaks the real OpenID
 * Connect authorization code flow: discovery, PKCE (S256), state, nonce, a signed ID token and a
 * JWKS. It exists only for tests. Production uses Auth0 through the AUTH0_* variables.
 */

export const API_PUBLIC_URL = "http://localhost:4000";
export const WEB_URL = "http://localhost:3000";
export const SESSION_COOKIE_NAME = "erp_session";

export interface Identity {
  email: string;
  subject: string;
  emailVerified: boolean;
}

interface PendingCode {
  nonce: string;
  challenge: string;
  redirectUri: string;
  identity: Identity;
}

export interface IdentityProvider {
  readonly settings: AuthSettings;
  /** The identity the next sign-in at the provider will produce. */
  nextIdentity: Identity | null;
  close(): Promise<void>;
}

const CLIENT_ID = "test-client-id";
const CLIENT_SECRET = "test-client-secret";

const sha256Base64Url = (value: string): string =>
  createHash("sha256").update(value).digest("base64url");

export async function startIdentityProvider(): Promise<IdentityProvider> {
  const { publicKey, privateKey } = await generateKeyPair("RS256", { extractable: true });
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: "test-key", alg: "RS256", use: "sig" };
  const codes = new Map<string, PendingCode>();
  let issuer = "";
  const provider: { nextIdentity: Identity | null } = { nextIdentity: null };

  const send = (res: http.ServerResponse, status: number, body: unknown, headers = {}): boolean => {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(JSON.stringify(body));
    return true;
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", issuer);
    if (req.method === "GET" && url.pathname === "/.well-known/openid-configuration") {
      return send(res, 200, {
        issuer,
        authorization_endpoint: `${issuer}authorize`,
        token_endpoint: `${issuer}oauth/token`,
        jwks_uri: `${issuer}jwks`,
        response_types_supported: ["code"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["client_secret_post"],
      });
    }
    if (req.method === "GET" && url.pathname === "/jwks") {
      return send(res, 200, { keys: [jwk] });
    }
    if (req.method === "GET" && url.pathname === "/authorize") {
      const identity = provider.nextIdentity;
      const redirectUri = url.searchParams.get("redirect_uri") ?? "";
      if (identity === null || url.searchParams.get("client_id") !== CLIENT_ID) {
        res.writeHead(400).end("no identity configured");
        return;
      }
      const code = randomBytes(16).toString("hex");
      codes.set(code, {
        nonce: url.searchParams.get("nonce") ?? "",
        challenge: url.searchParams.get("code_challenge") ?? "",
        redirectUri,
        identity,
      });
      const back = new URL(redirectUri);
      back.searchParams.set("code", code);
      back.searchParams.set("state", url.searchParams.get("state") ?? "");
      res.writeHead(302, { location: back.toString() }).end();
      return;
    }
    if (req.method === "POST" && url.pathname === "/oauth/token") {
      let body = "";
      req.setEncoding("utf8");
      req.on("data", (chunk: string) => {
        body += chunk;
      });
      req.on("end", () => {
        void (async () => {
          const form = new URLSearchParams(body);
          const pending = codes.get(form.get("code") ?? "");
          codes.delete(form.get("code") ?? "");
          if (
            pending === undefined ||
            form.get("client_id") !== CLIENT_ID ||
            form.get("client_secret") !== CLIENT_SECRET ||
            form.get("redirect_uri") !== pending.redirectUri ||
            sha256Base64Url(form.get("code_verifier") ?? "") !== pending.challenge
          ) {
            return send(res, 400, { error: "invalid_grant" });
          }
          const idToken = await new SignJWT({
            email: pending.identity.email,
            email_verified: pending.identity.emailVerified,
            nonce: pending.nonce,
          })
            .setProtectedHeader({ alg: "RS256", kid: "test-key" })
            .setIssuer(issuer)
            .setAudience(CLIENT_ID)
            .setSubject(pending.identity.subject)
            .setIssuedAt()
            .setExpirationTime("5m")
            .sign(privateKey);
          return send(res, 200, {
            access_token: randomBytes(16).toString("hex"),
            token_type: "Bearer",
            expires_in: 300,
            id_token: idToken,
          });
        })();
      });
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  issuer = `http://127.0.0.1:${String(port)}/`;

  const settings: AuthSettings = {
    issuer: new URL(issuer),
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    apiPublicUrl: API_PUBLIC_URL,
    webUrl: WEB_URL,
  };

  return {
    settings,
    get nextIdentity() {
      return provider.nextIdentity;
    },
    set nextIdentity(value: Identity | null) {
      provider.nextIdentity = value;
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      }),
  };
}

/** Environment for the API under test. No secrets are real; the stub provider is local. */
export function testEnv(databaseUrl: string): AppEnv {
  return parseEnv({
    NODE_ENV: "test",
    LOG_LEVEL: "error",
    DATABASE_URL: databaseUrl,
    DATABASE_POOL_MAX: "4",
    API_PORT: "4999",
    WEB_URL,
    API_PUBLIC_URL,
    CORS_ALLOWED_ORIGINS: "",
  });
}

export const OPERATOR = "api-test";
export const CORRELATION = "api-tests";

export async function provisionActive(
  platform: pg.Pool,
  slug: string,
  legalName: string,
): Promise<string> {
  const created = await platform.query<{ id: string }>(
    "SELECT provision_tenant($1,$2,$3,$4,$5,$6,$7,$8) AS id",
    [slug, legalName, "Asia/Kolkata", "en-IN", "INR", OPERATOR, "api test", CORRELATION],
  );
  const id = created.rows[0]?.id;
  if (id === undefined) throw new Error("provision_tenant returned no id");
  await platform.query("SELECT set_tenant_status($1,'active',$2,$3,$4)", [
    id,
    OPERATOR,
    "api test",
    CORRELATION,
  ]);
  for (const role of SYSTEM_ROLES) {
    await platform.query("SELECT erp_private.provision_system_role($1,$2,$3,$4::text[])", [
      id,
      role.code,
      role.name,
      [...role.permissions],
    ]);
  }
  return id;
}

export async function addDomain(app: pg.Pool, tenantId: string, hostname: string): Promise<void> {
  await withTenantTransaction(app, tenantId, async (tx) => {
    await tx.query(
      "INSERT INTO tenant_domains (tenant_id, hostname, verification_status) VALUES ($1,$2,'verified')",
      [tenantId, hostname],
    );
  });
}

/**
 * Creates an active user with the given system role in one institution, already linked to an
 * identity subject. Returns the cookie header value for a live session. The user row is written
 * with the migration role, because RLS hides a user from the runtime role until a membership
 * exists, and tests need to set the identity subject directly.
 */
export async function signedInUser(
  migrator: pg.Pool,
  app: pg.Pool,
  tenantId: string,
  email: string,
  roleCode: string,
): Promise<{ cookie: string; userId: string; membershipId: string }> {
  const subject = `test|${randomUUID()}`;
  const token = randomBytes(32).toString("base64url");
  const userId = randomUUID();
  await migrator.query(
    "INSERT INTO users (id, email, display_name, status, external_subject) VALUES ($1,$2,$3,'active',$4)",
    [userId, email, email.split("@")[0] ?? email, subject],
  );
  const membershipId = await withTenantTransaction(app, tenantId, async (tx) => {
    const membership = await tx.query<{ id: string }>(
      "INSERT INTO institution_memberships (tenant_id, user_id, status) VALUES ($1,$2,'active') RETURNING id",
      [tenantId, userId],
    );
    const id = membership.rows[0]?.id ?? "";
    await tx.query(
      `INSERT INTO role_assignments (tenant_id, membership_id, role_id, scope_type)
       SELECT $1, $2, r.id, 'institution' FROM roles r WHERE r.tenant_id = $1 AND r.code = $3`,
      [tenantId, id, roleCode],
    );
    await tx.query(
      `INSERT INTO auth_sessions (tenant_id, membership_id, token_hash, expires_at)
       VALUES ($1,$2,$3, now() + interval '1 hour')`,
      [tenantId, id, createHash("sha256").update(token).digest("hex")],
    );
    return id;
  });
  return { cookie: `${SESSION_COOKIE_NAME}=${token}`, userId, membershipId };
}

export interface SeededApplication {
  sessionId: string;
  applicationId: string;
}

/** One open session and one draft application for a tenant. */
export async function seedApplication(app: pg.Pool, tenantId: string): Promise<SeededApplication> {
  return withTenantTransaction(app, tenantId, async (tx) => {
    const year = await tx.query<{ id: string }>(
      "SELECT id FROM academic_years WHERE tenant_id = $1 AND code = '2026-27'",
      [tenantId],
    );
    const yearId = year.rows[0]?.id;
    if (yearId === undefined) {
      const created = await tx.query<{ id: string }>(
        "INSERT INTO academic_years (tenant_id, code, starts_on, ends_on, status) VALUES ($1,'2026-27','2026-07-01','2027-06-30','planned') RETURNING id",
        [tenantId],
      );
      if (created.rows[0] === undefined) throw new Error("academic year not created");
    }
    const yearRow = await tx.query<{ id: string }>(
      "SELECT id FROM academic_years WHERE tenant_id = $1 AND code = '2026-27'",
      [tenantId],
    );
    const session = await tx.query<{ id: string }>(
      `INSERT INTO admission_sessions (tenant_id, academic_year_id, code, name, status, currency,
         application_opens_on, application_closes_on)
       VALUES ($1,$2,$3,'Undergraduate','open','INR', current_date - 1, current_date + 30)
       RETURNING id`,
      [tenantId, yearRow.rows[0]?.id, `UG-${randomUUID().slice(0, 6).toUpperCase()}`],
    );
    const applicant = await tx.query<{ id: string }>(
      `INSERT INTO applicants (tenant_id, first_name, last_name, email)
       VALUES ($1,'Test','Applicant',$2) RETURNING id`,
      [tenantId, `applicant.${randomUUID().slice(0, 8)}@example.test`],
    );
    const application = await tx.query<{ id: string }>(
      `INSERT INTO admission_applications (tenant_id, application_number, applicant_id, admission_session_id)
       VALUES ($1,$2,$3,$4) RETURNING id`,
      [
        tenantId,
        `APP-${randomUUID().slice(0, 8).toUpperCase()}`,
        applicant.rows[0]?.id,
        session.rows[0]?.id,
      ],
    );
    return {
      sessionId: session.rows[0]?.id ?? "",
      applicationId: application.rows[0]?.id ?? "",
    };
  });
}

export function appPoolFor(url: string): pg.Pool {
  return createPool(url, 4);
}
