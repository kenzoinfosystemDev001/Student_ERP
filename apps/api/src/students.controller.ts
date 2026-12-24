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
  Patch,
  Post,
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
 * Student records: enrollment of a confirmed admission, the student profile, the lifecycle, and
 * the history of both. The database enforces the lifecycle transitions, the rule that a student
 * has an enrollment, and the append-only history. This file checks shape, records who changed
 * what, and returns the timeline.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MOBILE_DIGITS = /^\+?[0-9]{7,15}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const STATUS_CODE = /^[A-Z][A-Z_]{1,40}$/;

type Body = Record<string, unknown>;

function uuidValue(value: string): string {
  if (!UUID.test(value)) throw new BadRequestException("id must be a UUID");
  return value.toLowerCase();
}

function reasonField(body: Body): string {
  const value = body["reason"];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new BadRequestException("reason is required");
  }
  if (value.trim().length > 500)
    throw new BadRequestException("reason must be at most 500 characters");
  return value.trim();
}

interface DatabaseError {
  code?: string;
  constraint?: string;
  message: string;
}

function translateWriteError(error: unknown): never {
  const db = error as DatabaseError;
  if (db.code === "23505") throw new ConflictException("this record already exists");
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
  actor: string,
  action: string,
  targetType: string,
  targetId: string,
): Promise<void> {
  await tx.query(
    `INSERT INTO institution_audit_events (tenant_id, actor_user_id, action, target_type, target_id, outcome)
     VALUES ($1, $2, $3, $4, $5, 'success')`,
    [tenantId, actor, action, targetType, targetId],
  );
}

async function setActor(tx: PoolClient, userId: string, reason: string): Promise<void> {
  await tx.query("SELECT set_config('app.actor_user_id', $1, true)", [userId]);
  await tx.query("SELECT set_config('app.change_reason', $1, true)", [reason]);
}

/** Turns a confirmed admission into a student record and an enrollment. */
@Controller("v1/admissions/applications")
@UseGuards(TenantGuard, PrincipalGuard, PermissionGuard, RequestHeaderGuard)
export class StudentEnrollmentController {
  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {}

  @Post(":id/enroll")
  @HttpCode(201)
  @RequirePermissions("students.enroll")
  async enroll(
    @Req() request: PrincipalRequest,
    @Param("id") idRaw: string,
  ): Promise<{ student_id: string; student_number: string; application_status: string }> {
    const principal = request.principal;
    if (principal === undefined) throw new BadRequestException();
    const applicationId = uuidValue(idRaw);
    const tenantId = request.tenant?.id ?? "";
    const actor = principal.userId;

    try {
      return await withTenantTransaction(this.pool, tenantId, async (tx) => {
        const found = await tx.query<{
          status: string;
          applicant_id: string;
          admission_session_id: string;
          first_name: string;
          last_name: string;
          email: string;
          mobile: string | null;
          date_of_birth: string | null;
        }>(
          `SELECT a.status, a.applicant_id, a.admission_session_id, p.first_name, p.last_name, p.email, p.mobile,
                  pd.date_of_birth::text AS date_of_birth
             FROM admission_applications a
             JOIN applicants p ON p.id = a.applicant_id AND p.tenant_id = a.tenant_id
             LEFT JOIN application_personal_details pd ON pd.application_id = a.id
            WHERE a.id = $1`,
          [applicationId],
        );
        const application = found.rows[0];
        if (application === undefined) throw new NotFoundException();
        if (application.status !== "ADMISSION_CONFIRMED") {
          throw new UnprocessableEntityException("only a confirmed admission can be enrolled");
        }

        const first = await tx.query<{ offering_id: string }>(
          `SELECT offering_id FROM application_program_choices
            WHERE application_id = $1 ORDER BY preference_rank LIMIT 1`,
          [applicationId],
        );
        const offeringId = first.rows[0]?.offering_id;
        if (offeringId === undefined) {
          throw new UnprocessableEntityException("the application has no programme to enroll in");
        }

        const sequence = await tx.query<{ value: string }>(
          "SELECT erp_private.next_identifier_value('student')::text AS value",
        );
        const studentNumber = `STU-${String(new Date().getFullYear())}-${(sequence.rows[0]?.value ?? "0").padStart(5, "0")}`;

        await setActor(tx, actor, "enrolled from confirmed admission");
        const student = await tx.query<{ id: string }>(
          `INSERT INTO students
             (tenant_id, student_number, origin_applicant_id, first_name, last_name, email, mobile, date_of_birth)
           VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5, $6, $7)
           RETURNING id`,
          [
            studentNumber,
            application.applicant_id,
            application.first_name,
            application.last_name,
            application.email,
            application.mobile,
            application.date_of_birth,
          ],
        );
        const studentId = student.rows[0]?.id;
        if (studentId === undefined) throw new Error("student insert returned no row");

        await tx.query(
          `INSERT INTO student_enrollments
             (tenant_id, student_id, applicant_id, admission_application_id, admission_session_id, offering_id)
           VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5)`,
          [
            studentId,
            application.applicant_id,
            applicationId,
            application.admission_session_id,
            offeringId,
          ],
        );
        await tx.query("UPDATE admission_applications SET status = 'ENROLLED' WHERE id = $1", [
          applicationId,
        ]);
        await audit(tx, tenantId, actor, "students.enrolled", "student", studentId);
        return {
          student_id: studentId,
          student_number: studentNumber,
          application_status: "ENROLLED",
        };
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
}

/** The student record: detail and timeline, profile edits, and lifecycle changes. */
@Controller("v1/students")
@UseGuards(TenantGuard, PrincipalGuard, PermissionGuard)
export class StudentsController {
  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {}

  @Get(":id")
  @RequirePermissions("students.read")
  async detail(@Req() request: PrincipalRequest, @Param("id") idRaw: string) {
    const id = uuidValue(idRaw);
    const tenantId = request.tenant?.id ?? "";
    return withTenantTransaction(this.pool, tenantId, async (tx) => {
      const head = await tx.query<Record<string, string | null>>(
        `SELECT id, student_number, status, first_name, last_name, email, mobile,
                date_of_birth::text AS date_of_birth, created_at::text AS created_at
           FROM students WHERE id = $1`,
        [id],
      );
      const student = head.rows[0];
      if (student === undefined) throw new NotFoundException();

      const enrollment = await tx.query<Record<string, string>>(
        `SELECT e.status, e.enrolled_at::text AS enrolled_at, o.code AS programme_code, o.name AS programme_name,
                s.code AS session_code
           FROM student_enrollments e
           JOIN admission_offerings o ON o.id = e.offering_id AND o.tenant_id = e.tenant_id
           JOIN admission_sessions s ON s.id = e.admission_session_id AND s.tenant_id = e.tenant_id
          WHERE e.student_id = $1`,
        [id],
      );
      const next = await tx.query<{ to_status: string }>(
        "SELECT to_status FROM student_status_transitions WHERE from_status = $1 ORDER BY to_status",
        [student["status"] ?? ""],
      );
      const statusHistory = await tx.query<Record<string, string | null>>(
        `SELECT from_status, to_status, reason, occurred_at::text AS occurred_at
           FROM student_status_history WHERE student_id = $1 ORDER BY occurred_at DESC LIMIT 100`,
        [id],
      );
      const profileHistory = await tx.query<Record<string, string | null>>(
        `SELECT field_name, old_value, new_value, reason, occurred_at::text AS occurred_at
           FROM student_profile_history WHERE student_id = $1 ORDER BY occurred_at DESC LIMIT 100`,
        [id],
      );

      return {
        ...student,
        enrollment: enrollment.rows[0] ?? null,
        next_statuses: next.rows.map((row) => row.to_status),
        status_history: statusHistory.rows,
        profile_history: profileHistory.rows,
      };
    });
  }

  /**
   * Edits the profile. Only the fields sent are changed. Each changed field gets a history row
   * with the old value, the new value, who changed it, and the reason.
   */
  @Patch(":id")
  @RequirePermissions("students.manage")
  @UseGuards(RequestHeaderGuard)
  async update(
    @Req() request: PrincipalRequest,
    @Param("id") idRaw: string,
    @Body() body: Body,
  ): Promise<{ id: string; changed: string[] }> {
    const principal = request.principal;
    if (principal === undefined) throw new BadRequestException();
    const id = uuidValue(idRaw);
    const reason = reasonField(body);

    const requested: Record<string, string | null> = {};
    for (const key of ["first_name", "last_name"] as const) {
      if (body[key] === undefined) continue;
      const value = body[key];
      if (typeof value !== "string" || value.trim().length === 0 || value.trim().length > 100) {
        throw new BadRequestException(`${key} must be 1 to 100 characters`);
      }
      requested[key] = value.trim();
    }
    if (body["email"] !== undefined) {
      const value = body["email"];
      if (value === null || value === "") requested["email"] = null;
      else if (typeof value !== "string" || !EMAIL.test(value.trim())) {
        throw new BadRequestException("email is not valid");
      } else requested["email"] = value.trim().toLowerCase();
    }
    if (body["mobile"] !== undefined) {
      const value = body["mobile"];
      if (value === null || value === "") requested["mobile"] = null;
      else if (typeof value !== "string" || !MOBILE_DIGITS.test(value.replace(/[\s-]/g, ""))) {
        throw new BadRequestException("mobile is not valid");
      } else requested["mobile"] = value.replace(/[\s-]/g, "");
    }
    if (body["date_of_birth"] !== undefined) {
      const value = body["date_of_birth"];
      if (value === null || value === "") requested["date_of_birth"] = null;
      else if (typeof value !== "string" || !ISO_DATE.test(value)) {
        throw new BadRequestException("date_of_birth must be YYYY-MM-DD");
      } else requested["date_of_birth"] = value;
    }
    if (Object.keys(requested).length === 0) throw new BadRequestException("nothing to change");

    const tenantId = request.tenant?.id ?? "";
    const actor = principal.userId;
    try {
      return await withTenantTransaction(this.pool, tenantId, async (tx) => {
        const current = await tx.query<Record<string, string | null>>(
          `SELECT first_name, last_name, email, mobile, date_of_birth::text AS date_of_birth
             FROM students WHERE id = $1 FOR UPDATE`,
          [id],
        );
        const old = current.rows[0];
        if (old === undefined) throw new NotFoundException();

        const changes = Object.entries(requested).filter(([field, value]) => old[field] !== value);
        if (changes.length === 0) return { id, changed: [] };

        const merged = { ...old, ...requested };
        await setActor(tx, actor, reason);
        await tx.query(
          `UPDATE students SET first_name = $2, last_name = $3, email = $4, mobile = $5, date_of_birth = $6
            WHERE id = $1`,
          [
            id,
            merged["first_name"],
            merged["last_name"],
            merged["email"],
            merged["mobile"],
            merged["date_of_birth"],
          ],
        );
        for (const [field, value] of changes) {
          await tx.query(
            `INSERT INTO student_profile_history (tenant_id, student_id, field_name, old_value, new_value, actor_user_id, reason)
             VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5, $6)`,
            [id, field, old[field] ?? null, value, actor, reason],
          );
        }
        await audit(tx, tenantId, actor, "students.profile_updated", "student", id);
        return { id, changed: changes.map(([field]) => field) };
      });
    } catch (error) {
      if (error instanceof NotFoundException || error instanceof BadRequestException) throw error;
      translateWriteError(error);
    }
  }

  /** Moves the student to another lifecycle status. The database allows only listed transitions. */
  @Post(":id/status")
  @HttpCode(200)
  @RequirePermissions("students.manage")
  @UseGuards(RequestHeaderGuard)
  async changeStatus(
    @Req() request: PrincipalRequest,
    @Param("id") idRaw: string,
    @Body() body: Body,
  ): Promise<{ id: string; status: string }> {
    const principal = request.principal;
    if (principal === undefined) throw new BadRequestException();
    const id = uuidValue(idRaw);
    const status = body["status"];
    if (typeof status !== "string" || !STATUS_CODE.test(status)) {
      throw new BadRequestException("status is not a known student status");
    }
    const reason = reasonField(body);
    const tenantId = request.tenant?.id ?? "";
    const actor = principal.userId;
    try {
      return await withTenantTransaction(this.pool, tenantId, async (tx) => {
        await setActor(tx, actor, reason);
        const updated = await tx.query<{ id: string; status: string }>(
          "UPDATE students SET status = $2 WHERE id = $1 RETURNING id, status",
          [id, status],
        );
        const row = updated.rows[0];
        if (row === undefined) throw new NotFoundException();
        await audit(tx, tenantId, actor, "students.status_changed", "student", id);
        return row;
      });
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      translateWriteError(error);
    }
  }
}
