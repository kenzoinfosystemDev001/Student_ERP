"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ApiError, apiPatch, apiPost } from "./api";
import { requestContext } from "./session";

/**
 * Server actions for enquiries. They call the API with the visitor's session. The API checks
 * every permission; a hidden button in the page is never the only check.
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

function back(notice: string | null, error: string | null): never {
  revalidatePath("/enquiries");
  if (error !== null) redirect(`/enquiries?error=${encodeURIComponent(error)}`);
  redirect(`/enquiries?notice=${String(notice)}`);
}

export async function createEnquiry(form: FormData): Promise<void> {
  const context = await requestContext();
  const body: Record<string, string> = {
    first_name: text(form, "first_name"),
    last_name: text(form, "last_name"),
    source: text(form, "source"),
  };
  for (const key of ["email", "mobile", "follow_up_on", "internal_notes"]) {
    const value = text(form, key);
    if (value !== "") body[key] = value;
  }
  let failure: string | null = null;
  try {
    await apiPost("/v1/admissions/enquiries", context, body);
  } catch (error) {
    failure = failureMessage(error, "The enquiry could not be saved.");
  }
  back(failure === null ? "enquiry_created" : null, failure);
}

export async function updateEnquiry(form: FormData): Promise<void> {
  const context = await requestContext();
  const id = text(form, "enquiry_id");
  const body: Record<string, string> = {};
  const status = text(form, "status");
  if (status !== "") body.status = status;
  const followUp = text(form, "follow_up_on");
  if (followUp !== "") body.follow_up_on = followUp;
  let failure: string | null = null;
  try {
    await apiPatch(`/v1/admissions/enquiries/${encodeURIComponent(id)}`, context, body);
  } catch (error) {
    failure = failureMessage(error, "The enquiry could not be updated.");
  }
  back(failure === null ? "enquiry_updated" : null, failure);
}
