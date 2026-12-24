"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ApiError, apiPost } from "./api";
import { requestContext } from "./session";

/**
 * Server action for programme set-up. The API checks the permission and every rule; this action
 * only turns the form into the request and carries the result back to the page.
 */

function text(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function failureMessage(error: unknown): string {
  if (error instanceof ApiError && error.detail !== undefined) return error.detail;
  if (error instanceof ApiError && error.status === 403)
    return "You do not have permission to do that.";
  if (error instanceof ApiError && error.status === 401)
    return "Your session has ended. Please sign in again.";
  return "The programme could not be saved.";
}

export async function createProgramme(form: FormData): Promise<void> {
  const context = await requestContext();
  const sessionId = text(form, "admission_session_id");
  const rupees = Number(text(form, "application_fee_rupees") || "0");
  const seats = Number(text(form, "seats_total"));
  const body: Record<string, unknown> = {
    campus_code: text(form, "campus_code"),
    department_code: text(form, "department_code"),
    code: text(form, "code").toUpperCase(),
    name: text(form, "name"),
    program_level: text(form, "program_level"),
    selection_method: text(form, "selection_method"),
    seats_total: seats,
    application_fee_minor: Math.round(rupees * 100),
    status: text(form, "status") === "open" ? "open" : "draft",
  };

  let failure: string | null = null;
  try {
    await apiPost(
      `/v1/admissions/sessions/${encodeURIComponent(sessionId)}/offerings`,
      context,
      body,
    );
  } catch (error) {
    failure = failureMessage(error);
  }
  revalidatePath("/admissions/programmes");
  if (failure === null) redirect("/admissions/programmes?notice=programme_created");
  redirect(`/admissions/programmes?error=${encodeURIComponent(failure)}`);
}
