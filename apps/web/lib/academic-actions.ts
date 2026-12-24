"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ApiError, apiPost } from "./api";
import { requestContext } from "./session";

/**
 * Server actions for academic structure, curriculum and registration. The API checks every
 * permission and rule. These actions turn a form into a request and return to the page with a
 * notice or an error. The return path comes from the form and must stay inside this site.
 */

function text(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function number(form: FormData, name: string): number {
  return Number(text(form, name));
}

function failureMessage(error: unknown): string {
  if (error instanceof ApiError && error.detail !== undefined) return error.detail;
  if (error instanceof ApiError && error.status === 403)
    return "You do not have permission to do that.";
  if (error instanceof ApiError && error.status === 401)
    return "Your session has ended. Please sign in again.";
  return "The change could not be saved.";
}

function safeReturn(form: FormData): string {
  const value = text(form, "return_to");
  return value.startsWith("/") && !value.startsWith("//") ? value : "/academics";
}

/** Sends one request and returns to the page with a notice (success) or an error (failure). */
async function submit(
  form: FormData,
  path: string,
  body: Record<string, unknown>,
  notice: string,
): Promise<void> {
  const context = await requestContext();
  const back = safeReturn(form);
  let failure: string | null = null;
  try {
    await apiPost(path, context, body);
  } catch (error) {
    failure = failureMessage(error);
  }
  revalidatePath(back);
  const separator = back.includes("?") ? "&" : "?";
  if (failure !== null) redirect(`${back}${separator}error=${encodeURIComponent(failure)}`);
  redirect(`${back}${separator}notice=${notice}`);
}

export async function createAcademicProgramme(form: FormData): Promise<void> {
  await submit(
    form,
    "/v1/academics/programs",
    {
      department_id: text(form, "department_id"),
      code: text(form, "code").toUpperCase(),
      name: text(form, "name"),
      degree: text(form, "degree"),
      total_credits: number(form, "total_credits"),
    },
    "programme_created",
  );
}

export async function createAcademicCourse(form: FormData): Promise<void> {
  await submit(
    form,
    "/v1/academics/courses",
    {
      department_id: text(form, "department_id"),
      code: text(form, "code").toUpperCase(),
      title: text(form, "title"),
      credits: number(form, "credits"),
    },
    "course_created",
  );
}

export async function addAcademicPrerequisite(form: FormData): Promise<void> {
  await submit(
    form,
    `/v1/academics/courses/${encodeURIComponent(text(form, "course_id"))}/prerequisites`,
    { prerequisite_course_id: text(form, "prerequisite_course_id") },
    "prerequisite_added",
  );
}

export async function createAcademicSemester(form: FormData): Promise<void> {
  await submit(
    form,
    "/v1/academics/semesters",
    {
      academic_year_id: text(form, "academic_year_id"),
      number: number(form, "number"),
      name: text(form, "name"),
      starts_on: text(form, "starts_on"),
      ends_on: text(form, "ends_on"),
      registration_opens_on: text(form, "registration_opens_on"),
      registration_closes_on: text(form, "registration_closes_on"),
      max_credits: number(form, "max_credits"),
    },
    "semester_created",
  );
}

export async function setSemesterStatus(form: FormData): Promise<void> {
  const id = encodeURIComponent(text(form, "semester_id"));
  await submit(
    form,
    `/v1/academics/semesters/${id}/status`,
    { status: text(form, "status") },
    "semester_status_changed",
  );
}

export async function createAcademicOffering(form: FormData): Promise<void> {
  await submit(
    form,
    "/v1/academics/offerings",
    {
      semester_id: text(form, "semester_id"),
      course_id: text(form, "course_id"),
      section_code: text(form, "section_code").toUpperCase(),
      capacity: number(form, "capacity"),
    },
    "offering_created",
  );
}

export async function createCurriculumVersion(form: FormData): Promise<void> {
  await submit(
    form,
    `/v1/academics/programs/${encodeURIComponent(text(form, "program_id"))}/curricula`,
    {},
    "curriculum_created",
  );
}

export async function addCurriculumItem(form: FormData): Promise<void> {
  await submit(
    form,
    `/v1/academics/curricula/${encodeURIComponent(text(form, "version_id"))}/items`,
    {
      course_id: text(form, "course_id"),
      semester_number: number(form, "semester_number"),
      kind: text(form, "kind"),
    },
    "item_added",
  );
}

export async function removeCurriculumItem(form: FormData): Promise<void> {
  await submit(
    form,
    `/v1/academics/curricula/${encodeURIComponent(text(form, "version_id"))}/items/${encodeURIComponent(text(form, "item_id"))}/remove`,
    {},
    "item_removed",
  );
}

export async function moveCurriculum(form: FormData): Promise<void> {
  await submit(
    form,
    `/v1/academics/curricula/${encodeURIComponent(text(form, "version_id"))}/transition`,
    { to: text(form, "to") },
    "curriculum_moved",
  );
}

export async function approveCurriculum(form: FormData): Promise<void> {
  await submit(
    form,
    `/v1/academics/curricula/${encodeURIComponent(text(form, "version_id"))}/approve`,
    { reason: text(form, "reason") },
    "curriculum_approved",
  );
}

export async function recordCompletion(form: FormData): Promise<void> {
  await submit(
    form,
    `/v1/academics/students/${encodeURIComponent(text(form, "student_id"))}/completions`,
    { course_id: text(form, "course_id"), completed_on: text(form, "completed_on") },
    "completion_recorded",
  );
}

export async function registerForSection(form: FormData): Promise<void> {
  await submit(
    form,
    "/v1/academics/registrations",
    {
      student_id: text(form, "student_id"),
      course_offering_id: text(form, "course_offering_id"),
    },
    "registration_requested",
  );
}

export async function approveRegistration(form: FormData): Promise<void> {
  await submit(
    form,
    `/v1/academics/registrations/${encodeURIComponent(text(form, "registration_id"))}/approve`,
    { reason: text(form, "reason") },
    "registration_approved",
  );
}

export async function dropRegistration(form: FormData): Promise<void> {
  await submit(
    form,
    `/v1/academics/registrations/${encodeURIComponent(text(form, "registration_id"))}/drop`,
    { reason: text(form, "reason") || "dropped" },
    "registration_dropped",
  );
}
