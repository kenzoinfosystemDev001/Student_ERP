import type { AppEnv } from "@erp/config";

/**
 * Settings for the OpenID Connect sign-in. Built from the environment, or supplied directly by
 * tests. Secrets stay here and are never returned to a client or written to a log.
 */
export interface AuthSettings {
  /** Issuer URL of the identity provider, e.g. https://<tenant>.auth0.com/ */
  readonly issuer: URL;
  readonly clientId: string;
  readonly clientSecret: string;
  /** Public base URL of this API. The callback is <apiPublicUrl>/v1/auth/callback. */
  readonly apiPublicUrl: string;
  /** Web application base URL. Users are sent here after sign-in and sign-out. */
  readonly webUrl: string;
}

export const SESSION_COOKIE = "erp_session";
export const SESSION_LIFETIME_SECONDS = 8 * 60 * 60;
export const LOGIN_REQUEST_LIFETIME_SECONDS = 10 * 60;

/** Returns null when Auth0 is not configured. Sign-in then reports that it is unavailable. */
export function authSettingsFromEnv(env: AppEnv): AuthSettings | null {
  if (
    env.AUTH0_DOMAIN === undefined ||
    env.AUTH0_CLIENT_ID === undefined ||
    env.AUTH0_CLIENT_SECRET === undefined
  ) {
    return null;
  }
  return {
    issuer: new URL(`https://${env.AUTH0_DOMAIN}/`),
    clientId: env.AUTH0_CLIENT_ID,
    clientSecret: env.AUTH0_CLIENT_SECRET,
    apiPublicUrl: env.API_PUBLIC_URL,
    webUrl: env.WEB_URL,
  };
}
