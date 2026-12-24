"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ApiError, apiPost, apiPut } from "./api";
import { requestContext } from "./session";

/**
 * Server actions for application forms. They call the API with the visitor's session; the API
 * checks every permission and every rule. Errors go back to the page as a message.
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

function optional(form: FormData, name: string): string | undefined {
  const value = text(form, name);
  return value === "" ? undefined : value;
}

export async function createApplication(form: FormData): Promise<void> {
  const context = await requestContext();
  const offerings = form.getAll("offering_ids").filter((v): v is string => typeof v === "string");
  const body: Record<string, unknown> = {
    admission_session_id: text(form, "admission_session_id"),
    first_name: text(form, "first_name"),
    last_name: text(form, "last_name"),
    email: text(form, "email"),
    offering_ids: offerings,
    confirm_duplicate: form.get("confirm_duplicate") === "on",
  };
  const mobile = optional(form, "mobile");
  if (mobile !== undefined) body.mobile = mobile;
  const enquiryId = optional(form, "enquiry_id");
  if (enquiryId !== undefined) body.enquiry_id = enquiryId;

  let created: { id: string } | null = null;
  let failure: string | null = null;
  try {
    created = await apiPost<{ id: string }>("/v1/admissions/applications", context, body);
  } catch (error) {
    failure = failureMessage(error, "The application could not be created.");
  }
  revalidatePath("/admissions");
  if (created !== null) redirect(`/admissions/applications/${created.id}?notice=created`);
  redirect(`/admissions/applications/new?error=${encodeURIComponent(failure ?? "")}`);
}

/** Reads the personal, academic and guardian fields from the details form. */
function detailsPayload(form: FormData): Record<string, unknown> {
  const personal = {
    date_of_birth: text(form, "date_of_birth"),
    gender: text(form, "gender"),
    nationality: text(form, "nationality"),
    address_line: text(form, "address_line"),
    city: text(form, "city"),
    state: text(form, "state"),
    postal_code: text(form, "postal_code"),
  };
  const academic: Record<string, unknown>[] = [];
  for (const qualification of ["class_10", "class_12"]) {
    const institution = text(form, `${qualification}_institution`);
    if (institution === "") continue;
    const percentage = optional(form, `${qualification}_percentage`);
    academic.push({
      qualification,
      institution_name: institution,
      board_or_university: text(form, `${qualification}_board`),
      year_of_passing: Number(text(form, `${qualification}_year`)),
      ...(percentage === undefined ? {} : { percentage: Number(percentage) }),
    });
  }
  const guardian = {
    relation: text(form, "relation"),
    full_name: text(form, "guardian_name"),
    mobile: text(form, "guardian_mobile"),
    email: optional(form, "guardian_email"),
    occupation: text(form, "guardian_occupation"),
  };
  return { personal, academic, guardian };
}

export async function saveDetails(form: FormData): Promise<void> {
  const context = await requestContext();
  const id = text(form, "application_id");
  let failure: string | null = null;
  try {
    await apiPut(
      `/v1/admissions/applications/${encodeURIComponent(id)}/details`,
      context,
      detailsPayload(form),
    );
  } catch (error) {
    failure = failureMessage(error, "The details could not be saved.");
  }
  revalidatePath(`/admissions/applications/${id}`);
  redirect(
    failure === null
      ? `/admissions/applications/${id}?notice=details_saved`
      : `/admissions/applications/${id}?error=${encodeURIComponent(failure)}`,
  );
}

export async function submitApplication(form: FormData): Promise<void> {
  const context = await requestContext();
  const id = text(form, "application_id");
  let failure: string | null = null;
  try {
    await apiPost(`/v1/admissions/applications/${encodeURIComponent(id)}/submit`, context);
  } catch (error) {
    failure = failureMessage(error, "The application could not be submitted.");
  }
  revalidatePath(`/admissions/applications/${id}`);
  redirect(
    failure === null
      ? `/admissions/applications/${id}?notice=submitted`
      : `/admissions/applications/${id}?error=${encodeURIComponent(failure)}`,
  );
}
