import { requestContext } from "../../lib/session";

export const dynamic = "force-dynamic";

const MESSAGES: Record<string, string> = {
  sign_in_failed:
    "We could not sign you in. Use the work email you were invited with, and verify it with your provider first.",
  sign_in_unavailable: "Sign-in is not configured on this server yet.",
};

/** The API owns the sign-in redirect. This page only starts it, and explains any refusal. */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const query = await searchParams;
  const context = await requestContext();
  const apiBase = process.env.API_PUBLIC_URL ?? "http://localhost:4000";
  const message = query.error === undefined ? undefined : MESSAGES[query.error];

  return (
    <main className="signin">
      <section className="signin-card">
        <p className="brand-line">
          <span className="brand-mark" aria-hidden="true">
            S
          </span>
          Student ERP
        </p>
        <h1>Sign in</h1>
        <p className="page-lede">
          Staff and applicants sign in with their verified email, through the institution's identity
          provider.
        </p>
        {message === undefined ? null : (
          <p className="notice notice-bad" role="alert">
            {message}
          </p>
        )}
        <a className="button button-primary button-block" href={`${apiBase}/v1/auth/login`}>
          Continue to sign in
        </a>
        {context.cookie === undefined ? null : (
          <p className="page-lede">You are already signed in on this browser.</p>
        )}
      </section>
    </main>
  );
}
