"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ApiError, apiPatch, apiPost } from "./api";
import { requestContext } from "./session";

/**
 * Server actions for student records and enrollment. The API checks every permission and rule.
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

function back(path: string, notice: string | null, error: string | null): never {
  revalidatePath(path);
  if (error !== null) redirect(`${path}?error=${encodeURIComponent(error)}`);
  redirect(`${path}?notice=${String(notice)}`);
}

/** Changes only the profile fields the form sends. The reason is recorded in the history. */
export async function updateStudent(form: FormData): Promise<void> {
  const context = await requestContext();
  const id = text(form, "student_id");
  const path = `/students/${id}`;
  const body: Record<string, unknown> = { reason: text(form, "reason") };
  for (const key of ["first_name", "last_name", "email", "mobile", "date_of_birth"]) {
    const value = text(form, key);
    body[key] = value === "" ? null : value;
  }
  let failure: string | null = null;
  try {
    await apiPatch(`/v1/students/${encodeURIComponent(id)}`, context, body);
  } catch (error) {
    failure = failureMessage(error, "The profile could not be updated.");
  }
  back(path, failure === null ? "profile_updated" : null, failure);
}

export async function changeStudentStatus(form: FormData): Promise<void> {
  const context = await requestContext();
  const id = text(form, "student_id");
  const path = `/students/${id}`;
  let failure: string | null = null;
  try {
    await apiPost(`/v1/students/${encodeURIComponent(id)}/status`, context, {
      status: text(form, "status"),
      reason: text(form, "reason"),
    });
  } catch (error) {
    failure = failureMessage(error, "The status could not be changed.");
  }
  back(path, failure === null ? "status_changed" : null, failure);
}

export async function enrollApplication(form: FormData): Promise<void> {
  const context = await requestContext();
  const id = text(form, "application_id");
  const path = `/admissions/applications/${id}`;
  let created: { student_id: string } | null = null;
  let failure: string | null = null;
  try {
    created = await apiPost<{ student_id: string }>(
      `/v1/admissions/applications/${encodeURIComponent(id)}/enroll`,
      context,
    );
  } catch (error) {
    failure = failureMessage(error, "The applicant could not be enrolled.");
  }
  revalidatePath(path);
  if (created !== null) redirect(`/students/${created.student_id}?notice=enrolled`);
  redirect(`${path}?error=${encodeURIComponent(failure ?? "")}`);
}
