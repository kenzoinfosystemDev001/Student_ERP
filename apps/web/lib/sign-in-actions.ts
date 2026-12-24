"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { ApiError, apiPost } from "./api";
import { requestContext } from "./session";

/**
 * Username and password sign-in. The web server sends the credentials to the API, receives the
 * session token, and stores it in an HttpOnly cookie. The browser never sends the password to the
 * API directly, and the token is never placed in a URL.
 */

const SESSION_COOKIE = "erp_session";

export async function signInWithPassword(form: FormData): Promise<void> {
  const context = await requestContext();
  const email = typeof form.get("email") === "string" ? (form.get("email") as string).trim() : "";
  const password = typeof form.get("password") === "string" ? (form.get("password") as string) : "";

  let session: { token: string; maxAgeSeconds: number };
  try {
    session = await apiPost<{ token: string; maxAgeSeconds: number }>(
      "/v1/auth/password-login",
      context,
      {
        email,
        password,
      },
    );
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) redirect("/login?error=bad_password");
    redirect("/login?error=unavailable");
  }

  const incoming = await headers();
  const jar = await cookies();
  jar.set({
    name: SESSION_COOKIE,
    value: session.token,
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: session.maxAgeSeconds,
    secure: incoming.get("x-forwarded-proto") === "https",
  });
  redirect("/dashboard");
}
