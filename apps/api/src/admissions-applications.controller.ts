import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
  UnprocessableEntityException,
  UseGuards,
} from "@nestjs/common";
import { withTenantTransaction } from "@erp/database";
import type { Pool, PoolClient } from "pg";
import { DATABASE_POOL } from "./database.js";
import {
  PermissionGuard,
  PrincipalGuard,
  RequestHeaderGuard,
  RequirePermissions,
  type PrincipalRequest,
} from "./auth/auth.guards.js";
import { TenantGuard } from "./tenant.guard.js";

/**
 * Application routes for staff: create an application for an applicant, view it, record its
 * personal, academic and guardian details, and submit it.
 *
 * Rules that the database enforces (one open application per applicant per session, draft-only
 * changes, a programme choice before submission, an open session window) are not repeated here.
 * This file checks shape, detects likely duplicates, and makes sure the required sections are
 * complete before submission.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MOBILE_DIGITS = /^\+?[0-9]{7,15}$/;
const POSTAL = /^[0-9A-Za-z -]{3,10}$/;

const GENDERS = ["female", "male", "other", "undisclosed"] as const;
const QUALIFICATIONS = [
  "class_10",
  "class_12",
  "diploma",
  "bachelors",
  "masters",
  "other",
] as const;
const RELATIONS = ["father", "mother", "legal_guardian", "other"] as const;
/** Statuses that do not block a new application for the same session. Mirrors the database index. */
const ENDED_STATUSES = ["REJECTED", "WITHDRAWN", "EXPIRED", "OFFER_DECLINED"];

type Body = Record<string, unknown>;

function asObject(value: unknown, name: string): Body {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new BadRequestException(`${name} is required`);
  }
  return value as Body;
}

function textField(source: Body, key: string, max: number, required: boolean): string | null {
  const value = source[key];
  if (value === undefined || value === null || value === "") {
    if (required) throw new BadRequestException(`${key} is required`);
    return null;
  }
  if (typeof value !== "string") throw new BadRequestException(`${key} must be text`);
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    if (required) throw new BadRequestException(`${key} is required`);
    return null;
  }
  if (trimmed.length > max) {
    throw new BadRequestException(`${key} must be at most ${String(max)} characters`);
  }
  return trimmed;
}

function choiceField<T extends string>(
  source: Body,
  key: string,
  allowed: readonly T[],
  required: boolean,
): T | null {
  const value = textField(source, key, 40, required);
  if (value === null) return null;
  if (!(allowed as readonly string[]).includes(value)) {
    throw new BadRequestException(`${key} is not a known value`);
  }
  return value as T;
}

function dateField(source: Body, key: string, required: boolean): string | null {
  const value = textField(source, key, 10, required);
  if (value === null) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!ISO_DATE.test(value) || Number.isNaN(parsed.getTime())) {
    throw new BadRequestException(`${key} must be a date in YYYY-MM-DD form`);
  }
  if (parsed.getTime() > Date.now())
    throw new BadRequestException(`${key} cannot be in the future`);
  return value;
}

function numberField(
  source: Body,
  key: string,
  min: number,
  max: number,
  required: boolean,
  integer: boolean,
): number | null {
  const value = source[key];
  if (value === undefined || value === null || value === "") {
    if (required) throw new BadRequestException(`${key} is required`);
    return null;
  }
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed) || (integer && !Number.isInteger(parsed))) {
    throw new BadRequestException(`${key} must be a ${integer ? "whole number" : "number"}`);
  }
  if (parsed < min || parsed > max) {
    throw new BadRequestException(`${key} must be from ${String(min)} to ${String(max)}`);
  }
  return parsed;
}

function mobileField(source: Body, key: string, required: boolean): string | null {
  const raw = textField(source, key, 25, required);
  if (raw === null) return null;
  const normalized = raw.replace(/[\s-]/g, "");
  if (!MOBILE_DIGITS.test(normalized)) throw new BadRequestException(`${key} is not valid`);
  return normalized;
}

function emailField(source: Body, key: string, required: boolean): string | null {
  const raw = textField(source, key, 254, required);
  if (raw === null) return null;
  const email = raw.toLowerCase();
  if (!EMAIL.test(email)) throw new BadRequestException(`${key} is not valid`);
  return email;
}

function uuidValue(value: string): string {
  if (!UUID.test(value)) throw new BadRequestException("id must be a UUID");
  return value.toLowerCase();
}

interface DatabaseError {
  code?: string;
  constraint?: string;
  message: string;
}

function translateWriteError(error: unknown): never {
  const db = error as DatabaseError;
  if (db.code === "23505") {
    throw new ConflictException("this record already exists");
  }
  if (db.code === "23503" || db.code === "23514" || db.code === "P0001") {
    if (db.constraint !== undefined) {
      throw new UnprocessableEntityException(
        "the details do not satisfy the rules for this record",
      );
    }
    throw new UnprocessableEntityException(db.message);
  }
  throw error;
}

async function audit(
  tx: PoolClient,
  tenantId: string,
  actorUserId: string,
  action: string,
  targetId: string,
): Promise<void> {
  await tx.query(
    `INSERT INTO institution_audit_events (tenant_id, actor_user_id, action, target_type, target_id, outcome)
     VALUES ($1, $2, $3, 'admission_application', $4, 'success')`,
    [tenantId, actorUserId, action, targetId],
  );
}

async function setActor(tx: PoolClient, userId: string, reason: string): Promise<void> {
  await tx.query("SELECT set_config('app.actor_user_id', $1, true)", [userId]);
  await tx.query("SELECT set_config('app.change_reason', $1, true)", [reason]);
}

interface ApplicationDetail {
  id: string;
  application_number: string;
  status: string;
  admission_session_id: string;
  submitted_at: string | null;
  applicant: {
    id: string;
    first_name: string;
    last_name: string;
    email: string;
    mobile: string | null;
  };
  choices: Array<{ offering_id: string; code: string; name: string; preference_rank: number }>;
  personal: Record<string, unknown> | null;
  academic: Array<Record<string, unknown>>;
  guardian: Record<string, unknown> | null;
}

/** The enquiry an application starts from, if any. Checked against the database in the transaction. */
function optionalEnquiryId(body: Body): string | null {
  const value = body["enquiry_id"];
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new BadRequestException("enquiry_id must be a UUID");
  return uuidValue(value);
}

@Controller("v1/admissions/applications")
@UseGuards(TenantGuard, PrincipalGuard, PermissionGuard)
export class AdmissionsApplicationsController {
  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {}

  /** One application with its applicant, programme choices and details. */
  @Get(":id")
  @RequirePermissions("admissions.application_read")
  async detail(
    @Req() request: PrincipalRequest,
    @Param("id") idRaw: string,
  ): Promise<ApplicationDetail> {
    const id = uuidValue(idRaw);
    const tenantId = request.tenant?.id ?? "";
    return withTenantTransaction(this.pool, tenantId, async (tx) => {
      const head = await tx.query<{
        id: string;
        application_number: string;
        status: string;
        admission_session_id: string;
        submitted_at: string | null;
        applicant_id: string;
        first_name: string;
        last_name: string;
        email: string;
        mobile: string | null;
      }>(
        `SELECT a.id, a.application_number, a.status, a.admission_session_id,
                a.submitted_at::text AS submitted_at, a.applicant_id,
                p.first_name, p.last_name, p.email, p.mobile
           FROM admission_applications a
           JOIN applicants p ON p.id = a.applicant_id AND p.tenant_id = a.tenant_id
          WHERE a.id = $1`,
        [id],
      );
      const row = head.rows[0];
      if (row === undefined) throw new NotFoundException();

      const choices = await tx.query<{
        offering_id: string;
        code: string;
        name: string;
        preference_rank: number;
      }>(
        `SELECT c.offering_id, o.code, o.name, c.preference_rank
           FROM application_program_choices c
           JOIN admission_offerings o ON o.id = c.offering_id AND o.tenant_id = c.tenant_id
          WHERE c.application_id = $1
          ORDER BY c.preference_rank`,
        [id],
      );
      const personal = await tx.query<Record<string, unknown>>(
        `SELECT date_of_birth::text AS date_of_birth, gender, nationality, address_line, city, state, postal_code
           FROM application_personal_details WHERE application_id = $1`,
        [id],
      );
      const academic = await tx.query<Record<string, unknown>>(
        `SELECT qualification, institution_name, board_or_university, year_of_passing, percentage::text AS percentage
           FROM application_academic_records WHERE application_id = $1
          ORDER BY year_of_passing DESC, qualification`,
        [id],
      );
      const guardian = await tx.query<Record<string, unknown>>(
        `SELECT relation, full_name, mobile, email, occupation
           FROM application_guardians WHERE application_id = $1`,
        [id],
      );

      return {
        id: row.id,
        application_number: row.application_number,
        status: row.status,
        admission_session_id: row.admission_session_id,
        submitted_at: row.submitted_at,
        applicant: {
          id: row.applicant_id,
          first_name: row.first_name,
          last_name: row.last_name,
          email: row.email,
          mobile: row.mobile,
        },
        choices: choices.rows,
        personal: personal.rows[0] ?? null,
        academic: academic.rows,
        guardian: guardian.rows[0] ?? null,
      };
    });
  }

  /**
   * Creates a draft application for an applicant. The applicant is found by email or created.
   * A second open application for the same session is refused. A different applicant with the
   * same mobile number in the same session needs confirm_duplicate to continue.
   */
  @Post()
  @HttpCode(201)
  @RequirePermissions("admissions.application_manage")
  @UseGuards(RequestHeaderGuard)
  async create(
    @Req() request: PrincipalRequest,
    @Body() body: Body,
  ): Promise<{ id: string; application_number: string; status: string }> {
    const principal = request.principal;
    if (principal === undefined) throw new BadRequestException();
    const sessionId = uuidValue(textField(body, "admission_session_id", 36, true) ?? "");
    const enquiryId = optionalEnquiryId(body);
    let firstName = textField(body, "first_name", 100, enquiryId === null) ?? "";
    let lastName = textField(body, "last_name", 100, enquiryId === null) ?? "";
    let email = emailField(body, "email", enquiryId === null) ?? "";
    let mobile = mobileField(body, "mobile", false);
    const confirm = body["confirm_duplicate"] === true;
    const offeringsRaw = body["offering_ids"];
    if (!Array.isArray(offeringsRaw) || offeringsRaw.length < 1 || offeringsRaw.length > 10) {
      throw new BadRequestException("choose between 1 and 10 programmes");
    }
    const offerings = offeringsRaw.map((value) => {
      if (typeof value !== "string") throw new BadRequestException("offering_ids must be UUIDs");
      return uuidValue(value);
    });
    if (new Set(offerings).size !== offerings.length) {
      throw new BadRequestException("each programme can be chosen only once");
    }

    const tenantId = request.tenant?.id ?? "";
    const actor = principal.userId;
    try {
      return await withTenantTransaction(this.pool, tenantId, async (tx) => {
        if (enquiryId !== null) {
          const found = await tx.query<{
            first_name: string;
            last_name: string;
            email: string | null;
            mobile: string | null;
            admission_session_id: string | null;
            status: string;
          }>(
            "SELECT first_name, last_name, email, mobile, admission_session_id, status FROM admission_enquiries WHERE id = $1",
            [enquiryId],
          );
          const enquiry = found.rows[0];
          if (enquiry === undefined) throw new NotFoundException("enquiry not found");
          if (enquiry.admission_session_id !== null && enquiry.admission_session_id !== sessionId) {
            throw new UnprocessableEntityException(
              "this enquiry belongs to a different admission session",
            );
          }
          if (enquiry.status === "lost") {
            throw new UnprocessableEntityException("this enquiry is closed as lost");
          }
          firstName = firstName !== "" ? firstName : enquiry.first_name;
          lastName = lastName !== "" ? lastName : enquiry.last_name;
          email = email !== "" ? email : (enquiry.email ?? "");
          mobile =
            mobile ?? (enquiry.mobile === null ? null : enquiry.mobile.replace(/[\s-]/g, ""));
          if (email === "") throw new BadRequestException("an email address is required");
        }
        let applicantId: string;
        const existing = await tx.query<{ id: string }>(
          "SELECT id FROM applicants WHERE email = $1",
          [email],
        );
        if (existing.rows[0] !== undefined) {
          applicantId = existing.rows[0].id;
          await tx.query(
            `UPDATE applicants SET first_name = $2, last_name = $3, mobile = COALESCE($4, mobile)
              WHERE id = $1`,
            [applicantId, firstName, lastName, mobile],
          );
        } else {
          const inserted = await tx.query<{ id: string }>(
            `INSERT INTO applicants (tenant_id, first_name, last_name, email, mobile)
             VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4) RETURNING id`,
            [firstName, lastName, email, mobile],
          );
          const row = inserted.rows[0];
          if (row === undefined) throw new Error("applicant insert returned no row");
          applicantId = row.id;
        }

        const open = await tx.query(
          `SELECT 1 FROM admission_applications
            WHERE applicant_id = $1 AND admission_session_id = $2
              AND NOT (status = ANY($3::text[]))`,
          [applicantId, sessionId, ENDED_STATUSES],
        );
        if (open.rows.length > 0) {
          throw new ConflictException(
            "this applicant already has an open application for this session",
          );
        }

        if (mobile !== null && !confirm) {
          const sameMobile = await tx.query(
            `SELECT 1 FROM applicants p
              WHERE p.mobile = $1 AND p.id <> $2
                AND EXISTS (SELECT 1 FROM admission_applications a
                             WHERE a.applicant_id = p.id AND a.admission_session_id = $3
                               AND NOT (a.status = ANY($4::text[])))`,
            [mobile, applicantId, sessionId, ENDED_STATUSES],
          );
          if (sameMobile.rows.length > 0) {
            throw new ConflictException(
              "another applicant with this mobile number has an open application in this session. Confirm to continue.",
            );
          }
        }

        const sequence = await tx.query<{ value: string }>(
          "SELECT erp_private.next_identifier_value('application')::text AS value",
        );
        const number = `APP-${String(new Date().getFullYear())}-${(sequence.rows[0]?.value ?? "0").padStart(5, "0")}`;

        await setActor(tx, actor, "application created");
        const created = await tx.query<{ id: string; status: string }>(
          `INSERT INTO admission_applications
             (tenant_id, application_number, applicant_id, admission_session_id, status, enquiry_id)
           VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, 'DRAFT', $4)
           RETURNING id, status`,
          [number, applicantId, sessionId, enquiryId],
        );
        const application = created.rows[0];
        if (application === undefined) throw new Error("application insert returned no row");

        if (enquiryId !== null) {
          await tx.query("UPDATE admission_enquiries SET status = 'converted' WHERE id = $1", [
            enquiryId,
          ]);
        }
        for (const [index, offeringId] of offerings.entries()) {
          await tx.query(
            `INSERT INTO application_program_choices
               (tenant_id, application_id, admission_session_id, offering_id, preference_rank)
             VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4)`,
            [application.id, sessionId, offeringId, index + 1],
          );
        }
        await audit(tx, tenantId, actor, "admissions.application_created", application.id);
        return { id: application.id, application_number: number, status: application.status };
      });
    } catch (error) {
      if (error instanceof ConflictException || error instanceof BadRequestException) throw error;
      translateWriteError(error);
    }
  }

  /** Replaces the personal, academic and guardian details. Allowed only while the application is DRAFT. */
  @Put(":id/details")
  @RequirePermissions("admissions.application_manage")
  @UseGuards(RequestHeaderGuard)
  async details(
    @Req() request: PrincipalRequest,
    @Param("id") idRaw: string,
    @Body() body: Body,
  ): Promise<{ id: string; status: string }> {
    const principal = request.principal;
    if (principal === undefined) throw new BadRequestException();
    const id = uuidValue(idRaw);

    const personal = asObject(body["personal"], "personal");
    const dateOfBirth = dateField(personal, "date_of_birth", true) ?? "";
    const gender = choiceField(personal, "gender", GENDERS, true) ?? "undisclosed";
    const personalValues = {
      dateOfBirth,
      gender,
      nationality: textField(personal, "nationality", 100, true) ?? "",
      addressLine: textField(personal, "address_line", 300, true) ?? "",
      city: textField(personal, "city", 100, true) ?? "",
      state: textField(personal, "state", 100, true) ?? "",
      postalCode: textField(personal, "postal_code", 10, true) ?? "",
    };
    if (!POSTAL.test(personalValues.postalCode))
      throw new BadRequestException("postal_code is not valid");

    const academicRaw = body["academic"];
    if (!Array.isArray(academicRaw) || academicRaw.length < 1 || academicRaw.length > 6) {
      throw new BadRequestException("give between 1 and 6 academic qualifications");
    }
    const academic = academicRaw.map((item) => {
      const record = asObject(item, "academic record");
      const percentage = numberField(record, "percentage", 0, 100, false, false);
      return {
        qualification: choiceField(record, "qualification", QUALIFICATIONS, true) ?? "other",
        institution: textField(record, "institution_name", 200, true) ?? "",
        board: textField(record, "board_or_university", 200, true) ?? "",
        year: numberField(record, "year_of_passing", 1950, 2100, true, true) ?? 0,
        percentage,
      };
    });

    const guardian = asObject(body["guardian"], "guardian");
    const guardianValues = {
      relation: choiceField(guardian, "relation", RELATIONS, true) ?? "other",
      fullName: textField(guardian, "full_name", 100, true) ?? "",
      mobile: mobileField(guardian, "mobile", true) ?? "",
      email: emailField(guardian, "email", false),
      occupation: textField(guardian, "occupation", 100, true) ?? "",
    };

    const tenantId = request.tenant?.id ?? "";
    const actor = principal.userId;
    try {
      return await withTenantTransaction(this.pool, tenantId, async (tx) => {
        const current = await tx.query<{ status: string }>(
          "SELECT status FROM admission_applications WHERE id = $1",
          [id],
        );
        const status = current.rows[0]?.status;
        if (status === undefined) throw new NotFoundException();
        if (status !== "DRAFT") {
          throw new UnprocessableEntityException(
            "details can be changed only while the application is a draft",
          );
        }

        await setActor(tx, actor, "application details updated");
        await tx.query(
          `INSERT INTO application_personal_details
             (tenant_id, application_id, date_of_birth, gender, nationality, address_line, city, state, postal_code)
           VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (tenant_id, application_id) DO UPDATE SET
             date_of_birth = EXCLUDED.date_of_birth, gender = EXCLUDED.gender,
             nationality = EXCLUDED.nationality, address_line = EXCLUDED.address_line,
             city = EXCLUDED.city, state = EXCLUDED.state, postal_code = EXCLUDED.postal_code`,
          [
            id,
            personalValues.dateOfBirth,
            personalValues.gender,
            personalValues.nationality,
            personalValues.addressLine,
            personalValues.city,
            personalValues.state,
            personalValues.postalCode,
          ],
        );
        await tx.query("DELETE FROM application_academic_records WHERE application_id = $1", [id]);
        for (const record of academic) {
          await tx.query(
            `INSERT INTO application_academic_records
               (tenant_id, application_id, qualification, institution_name, board_or_university, year_of_passing, percentage)
             VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5, $6)`,
            [
              id,
              record.qualification,
              record.institution,
              record.board,
              record.year,
              record.percentage,
            ],
          );
        }
        await tx.query(
          `INSERT INTO application_guardians
             (tenant_id, application_id, relation, full_name, mobile, email, occupation)
           VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5, $6)
           ON CONFLICT (tenant_id, application_id) DO UPDATE SET
             relation = EXCLUDED.relation, full_name = EXCLUDED.full_name, mobile = EXCLUDED.mobile,
             email = EXCLUDED.email, occupation = EXCLUDED.occupation`,
          [
            id,
            guardianValues.relation,
            guardianValues.fullName,
            guardianValues.mobile,
            guardianValues.email,
            guardianValues.occupation,
          ],
        );
        await audit(tx, tenantId, actor, "admissions.application_details_updated", id);
        return { id, status };
      });
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof UnprocessableEntityException ||
        error instanceof BadRequestException
      ) {
        throw error;
      }
      translateWriteError(error);
    }
  }

  /** Submits a draft. The database checks the programme choice and the session window. */
  @Post(":id/submit")
  @HttpCode(200)
  @RequirePermissions("admissions.application_manage")
  @UseGuards(RequestHeaderGuard)
  async submit(
    @Req() request: PrincipalRequest,
    @Param("id") idRaw: string,
  ): Promise<{ id: string; status: string; application_number: string }> {
    const principal = request.principal;
    if (principal === undefined) throw new BadRequestException();
    const id = uuidValue(idRaw);
    const tenantId = request.tenant?.id ?? "";
    const actor = principal.userId;
    try {
      return await withTenantTransaction(this.pool, tenantId, async (tx) => {
        const head = await tx.query<{ status: string; application_number: string }>(
          "SELECT status, application_number FROM admission_applications WHERE id = $1",
          [id],
        );
        const current = head.rows[0];
        if (current === undefined) throw new NotFoundException();
        if (current.status !== "DRAFT") {
          throw new UnprocessableEntityException("only a draft application can be submitted");
        }

        const missing: string[] = [];
        const personal = await tx.query(
          "SELECT 1 FROM application_personal_details WHERE application_id = $1",
          [id],
        );
        if (personal.rows.length === 0) missing.push("personal details");
        const academic = await tx.query(
          "SELECT 1 FROM application_academic_records WHERE application_id = $1",
          [id],
        );
        if (academic.rows.length === 0) missing.push("academic qualifications");
        const guardian = await tx.query(
          "SELECT 1 FROM application_guardians WHERE application_id = $1",
          [id],
        );
        if (guardian.rows.length === 0) missing.push("guardian information");
        if (missing.length > 0) {
          throw new UnprocessableEntityException(`add ${missing.join(", ")} before submitting`);
        }

        await setActor(tx, actor, "submitted by staff");
        const updated = await tx.query<{ id: string; status: string }>(
          `UPDATE admission_applications SET status = 'SUBMITTED'
            WHERE id = $1 AND status = 'DRAFT'
            RETURNING id, status`,
          [id],
        );
        const row = updated.rows[0];
        if (row === undefined)
          throw new UnprocessableEntityException("the application could not be submitted");
        await audit(tx, tenantId, actor, "admissions.application_submitted", row.id);
        return { id: row.id, status: row.status, application_number: current.application_number };
      });
    } catch (error) {
      if (error instanceof NotFoundException || error instanceof UnprocessableEntityException)
        throw error;
      translateWriteError(error);
    }
  }
}
