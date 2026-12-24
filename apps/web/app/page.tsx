import { redirect } from "next/navigation";

/** The console lives under /dashboard. Visitors without a session are sent to sign-in there. */
export default function HomePage() {
  redirect("/dashboard");
}
