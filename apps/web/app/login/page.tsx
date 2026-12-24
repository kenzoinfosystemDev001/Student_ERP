import { requestContext } from "../../lib/session";
import { signInWithPassword } from "../../lib/sign-in-actions";

export const dynamic = "force-dynamic";

const MESSAGES: Record<string, string> = {
  bad_password: "The email or password is not right. Check it and try again.",
  unavailable: "Sign-in is not available right now. Try again in a moment.",
};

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
        {message === undefined ? null : (
          <p className="notice notice-bad" role="alert">
            {message}
          </p>
        )}
        <form action={signInWithPassword} className="form-grid">
          <label>
            Email
            <input name="email" type="email" autoComplete="username" required maxLength={254} />
          </label>
          <label>
            Password
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              required
              maxLength={256}
            />
          </label>
          <div className="form-actions">
            <button type="submit" className="button button-primary button-block">
              Sign in
            </button>
          </div>
        </form>
        <p className="page-lede">
          Your institution may use single sign-on instead.{" "}
          <a href={`${apiBase}/v1/auth/login`}>Sign in with single sign-on</a>
        </p>
        {context.cookie === undefined ? null : (
          <p className="page-lede">You are already signed in on this browser.</p>
        )}
      </section>
    </main>
  );
}
