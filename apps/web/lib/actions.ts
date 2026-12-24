"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ApiError, apiPatch, apiPost } from "./api";
import { requestContext } from "./session";

/**
 * Server actions for the console. They run on the web server and call the API with the visitor's
 * session. The API enforces every permission; a hidden button here is never the only check.
 */

function text(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function failureMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.detail !== undefined) return error.detail;
  if (error instanceof ApiError && error.status === 401)
    return "Your session has ended. Please sign in again.";
  if (error instanceof ApiError && error.status === 403)
    return "You do not have permission to do that.";
  return fallback;
}

export async function signOut(): Promise<void> {
  const context = await requestContext();
  try {
    await apiPost("/v1/auth/logout", context);
  } catch {
    // The cookie is cleared below even if the API cannot be reached.
  }
  const jar = await cookies();
  jar.delete("erp_session");
  redirect("/login");
}

export async function createSession(form: FormData): Promise<void> {
  const context = await requestContext();
  let failure: string | null = null;
  try {
    await apiPost("/v1/admissions/sessions", context, {
      academic_year_code: text(form, "academic_year_code"),
      code: text(form, "code").toUpperCase(),
      name: text(form, "name"),
      currency: text(form, "currency").toUpperCase(),
      application_opens_on: text(form, "application_opens_on"),
      application_closes_on: text(form, "application_closes_on"),
    });
  } catch (error) {
    failure = failureMessage(error, "The session could not be created.");
  }
  revalidatePath("/admissions");
  redirect(
    failure === null
      ? "/admissions?notice=session_created"
      : `/admissions?error=${encodeURIComponent(failure)}`,
  );
}

export async function changeApplicationStatus(form: FormData): Promise<void> {
  const context = await requestContext();
  const id = text(form, "application_id");
  let failure: string | null = null;
  try {
    await apiPatch(`/v1/admissions/applications/${encodeURIComponent(id)}/status`, context, {
      status: text(form, "status"),
      reason: text(form, "reason") || "staff review",
    });
  } catch (error) {
    failure = failureMessage(error, "The status could not be changed.");
  }
  revalidatePath("/admissions");
  redirect(
    failure === null
      ? "/admissions?notice=status_changed"
      : `/admissions?error=${encodeURIComponent(failure)}`,
  );
}
