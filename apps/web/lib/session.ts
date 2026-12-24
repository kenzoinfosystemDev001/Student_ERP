import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { ApiError, apiGet, type RequestContext } from "./api";

/** Who is signed in, and what they may do in this institution. Mirrors GET /v1/auth/me. */
export interface Me {
  readonly displayName: string;
  readonly email: string;
  readonly permissions: readonly string[];
}

const SESSION_COOKIE = "erp_session";

/** The host and session cookie of the current page request. */
export async function requestContext(): Promise<RequestContext> {
  const incoming = await headers();
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  return {
    host: incoming.get("host") ?? "",
    cookie: token === undefined ? undefined : `${SESSION_COOKIE}=${token}`,
  };
}

/**
 * Requires a signed-in user. Sends the visitor to sign-in when there is no session, or when the
 * session has expired or been revoked.
 */
export async function requireMe(): Promise<Me> {
  const context = await requestContext();
  if (context.cookie === undefined) redirect("/login");
  try {
    return await apiGet<Me>("/v1/auth/me", context);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) redirect("/login");
    throw error;
  }
}

export function can(me: Me, permission: string): boolean {
  return me.permissions.includes(permission);
}
