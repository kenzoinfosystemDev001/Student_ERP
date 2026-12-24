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
  Query,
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
 * Academic structure, curriculum and course registration. The database holds the status rules, the
 * frozen approved curriculum, the registration history and the tenant isolation. This file checks
 * shape, reads the registration window, capacity, credit limit and prerequisites inside a locked
 * transaction, and records who did what.
 *
 * Reads need academic.read. Structure needs academic.structure_manage. Approving a curriculum needs
 * academic.curriculum_approve. Completions and registrations need academic.registration_manage.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CODE = /^[A-Z0-9][A-Z0-9_-]{1,31}$/;
const SECTION = /^[A-Z0-9]{1,8}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DEGREES = ["bachelors", "masters", "diploma", "certificate", "doctoral"] as const;
const KINDS = ["core", "elective"] as const;

type Body = Record<string, unknown>;

interface DatabaseError {
  code?: string;
  constraint?: string;
  message: string;
}

function uuidValue(value: string, name = "id"): string {
  if (!UUID.test(value)) throw new BadRequestException(`${name} must be a UUID`);
  return value.toLowerCase();
}

function textField(body: Body, key: string, max: number, pattern?: RegExp): string {
  const value = body[key];
  if (typeof value !== "string" || value.trim().length === 0 || value.trim().length > max) {
    throw new BadRequestException(`${key} must be 1 to ${String(max)} characters`);
  }
  const trimmed = value.trim();
  if (pattern !== undefined && !pattern.test(trimmed)) {
    throw new BadRequestException(`${key} is not in the expected format`);
  }
  return trimmed;
}

function integerField(body: Body, key: string, min: number, max: number): number {
  const value = body[key];
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new BadRequestException(
      `${key} must be a whole number from ${String(min)} to ${String(max)}`,
    );
  }
  return value;
}

function dateField(body: Body, key: string): string {
  const value = body[key];
  if (typeof value !== "string" || !ISO_DATE.test(value)) {
    throw new BadRequestException(`${key} must be a date as YYYY-MM-DD`);
  }
  return value;
}

function optionalReason(body: Body | undefined): string {
  const value = body?.["reason"];
  if (value === undefined) return "";
  if (typeof value !== "string" || value.trim().length > 500) {
    throw new BadRequestException("reason must be at most 500 characters");
  }
  return value.trim();
}

function translateWriteError(error: unknown): never {
  const db = error as DatabaseError;
  if (db.code === "23505") throw new ConflictException("this record already exists");
  if (db.code === "23503" || db.code === "23514" || db.code === "P0001") {
    if (db.code === "P0001") throw new UnprocessableEntityException(db.message);
    throw new UnprocessableEntityException("the details do not satisfy the rules for this record");
  }
  throw error;
}

async function setActor(tx: PoolClient, userId: string, reason: string): Promise<void> {
  await tx.query("SELECT set_config('app.actor_user_id', $1, true)", [userId]);
  await tx.query("SELECT set_config('app.change_reason', $1, true)", [reason]);
}

async function audit(
  tx: PoolClient,
  tenantId: string,
  actor: string,
  action: string,
  targetId: string,
): Promise<void> {
  await tx.query(
    `INSERT INTO institution_audit_events (tenant_id, actor_user_id, action, target_type, target_id, outcome)
     VALUES ($1, $2, $3, 'academic', $4, 'success')`,
    [tenantId, actor, action, targetId],
  );
}

@Controller("v1/academics")
@UseGuards(TenantGuard, PrincipalGuard, PermissionGuard)
export class AcademicsController {
  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {}

  /** Everything an academic page needs to draw its pickers and lists, in one read. */
  @Get("catalog")
  @RequirePermissions("academic.read")
  async catalog(@Req() request: PrincipalRequest) {
    const tenantId = request.tenant?.id ?? "";
    return withTenantTransaction(this.pool, tenantId, async (tx) => {
      const departments = await tx.query(
        "SELECT id, code, name FROM departments WHERE status = 'active' ORDER BY code",
      );
      const years = await tx.query(
        "SELECT id, code, starts_on::text, ends_on::text, status FROM academic_years ORDER BY starts_on DESC",
      );
      const programs = await tx.query(
        `SELECT p.id, p.code, p.name, p.degree, p.total_credits, p.status, d.code AS department_code,
                (SELECT cv.version_number FROM curriculum_versions cv
                  WHERE cv.program_id = p.id AND cv.status = 'approved') AS approved_version
           FROM programs p JOIN departments d ON d.id = p.department_id ORDER BY p.code`,
      );
      const courses = await tx.query(
        `SELECT c.id, c.code, c.title, c.credits, c.status, d.code AS department_code,
                COALESCE((SELECT json_agg(json_build_object('id', r.id, 'code', r.code) ORDER BY r.code)
                            FROM course_prerequisites cp JOIN courses r ON r.id = cp.prerequisite_course_id
                           WHERE cp.course_id = c.id), '[]'::json) AS prerequisites
           FROM courses c JOIN departments d ON d.id = c.department_id ORDER BY c.code`,
      );
      const semesters = await tx.query(
        `SELECT s.id, s.number, s.name, s.starts_on::text, s.ends_on::text, s.registration_opens_on::text,
                s.registration_closes_on::text, s.max_credits, s.status, y.code AS year_code
           FROM semesters s JOIN academic_years y ON y.id = s.academic_year_id ORDER BY s.starts_on DESC, s.number`,
      );
      const offerings = await tx.query(
        `SELECT o.id, o.section_code, o.capacity, o.status, o.semester_id, c.code AS course_code, c.title,
                c.credits, (SELECT count(*)::int FROM course_registrations r
                             WHERE r.course_offering_id = o.id AND r.status <> 'dropped') AS registered
           FROM course_offerings o JOIN courses c ON c.id = o.course_id ORDER BY c.code, o.section_code`,
      );
      return {
        departments: departments.rows,
        academic_years: years.rows,
        programs: programs.rows,
        courses: courses.rows,
        semesters: semesters.rows,
        offerings: offerings.rows,
      };
    });
  }

  @Post("programs")
  @HttpCode(201)
  @RequirePermissions("academic.structure_manage")
  @UseGuards(RequestHeaderGuard)
  async createProgram(
    @Req() request: PrincipalRequest,
    @Body() body: Body,
  ): Promise<{ id: string }> {
    const principal = requirePrincipal(request);
    const departmentId = uuidValue(textField(body, "department_id", 40), "department_id");
    const code = textField(body, "code", 32, CODE);
    const name = textField(body, "name", 200);
    const degree = textField(body, "degree", 20);
    if (!(DEGREES as readonly string[]).includes(degree))
      throw new BadRequestException("degree is not known");
    const totalCredits = integerField(body, "total_credits", 1, 400);
    const tenantId = request.tenant?.id ?? "";
    try {
      return await withTenantTransaction(this.pool, tenantId, async (tx) => {
        const created = await tx.query<{ id: string }>(
          `INSERT INTO programs (tenant_id, department_id, code, name, degree, total_credits)
           VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5) RETURNING id`,
          [departmentId, code, name, degree, totalCredits],
        );
        const id = created.rows[0]?.id ?? "";
        await audit(tx, tenantId, principal.userId, "academics.program_created", id);
        return { id };
      });
    } catch (error) {
      translateWriteError(error);
    }
  }

  @Post("courses")
  @HttpCode(201)
  @RequirePermissions("academic.structure_manage")
  @UseGuards(RequestHeaderGuard)
  async createCourse(
    @Req() request: PrincipalRequest,
    @Body() body: Body,
  ): Promise<{ id: string }> {
    const principal = requirePrincipal(request);
    const departmentId = uuidValue(textField(body, "department_id", 40), "department_id");
    const code = textField(body, "code", 32, CODE);
    const title = textField(body, "title", 200);
    const credits = integerField(body, "credits", 0, 20);
    const tenantId = request.tenant?.id ?? "";
    try {
      return await withTenantTransaction(this.pool, tenantId, async (tx) => {
        const created = await tx.query<{ id: string }>(
          `INSERT INTO courses (tenant_id, department_id, code, title, credits)
           VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4) RETURNING id`,
          [departmentId, code, title, credits],
        );
        const id = created.rows[0]?.id ?? "";
        await audit(tx, tenantId, principal.userId, "academics.course_created", id);
        return { id };
      });
    } catch (error) {
      translateWriteError(error);
    }
  }

  /** Adds a prerequisite. Refuses a link that would close a loop of prerequisites. */
  @Post("courses/:id/prerequisites")
  @HttpCode(201)
  @RequirePermissions("academic.structure_manage")
  @UseGuards(RequestHeaderGuard)
  async addPrerequisite(
    @Req() request: PrincipalRequest,
    @Param("id") idRaw: string,
    @Body() body: Body,
  ): Promise<{ course_id: string; prerequisite_course_id: string }> {
    const principal = requirePrincipal(request);
    const courseId = uuidValue(idRaw);
    const requiredId = uuidValue(
      textField(body, "prerequisite_course_id", 40),
      "prerequisite_course_id",
    );
    if (courseId === requiredId)
      throw new UnprocessableEntityException("a course cannot require itself");
    const tenantId = request.tenant?.id ?? "";
    return withTenantTransaction(this.pool, tenantId, async (tx) => {
      const loop = await tx.query(
        `WITH RECURSIVE reach AS (
           SELECT prerequisite_course_id AS id FROM course_prerequisites
            WHERE tenant_id = current_setting('app.tenant_id')::uuid AND course_id = $1
           UNION
           SELECT p.prerequisite_course_id FROM course_prerequisites p
             JOIN reach r ON p.course_id = r.id
            WHERE p.tenant_id = current_setting('app.tenant_id')::uuid)
         SELECT 1 FROM reach WHERE id = $2`,
        [requiredId, courseId],
      );
      if (loop.rowCount !== 0) {
        throw new UnprocessableEntityException("this prerequisite would make a loop of courses");
      }
      try {
        await tx.query(
          `INSERT INTO course_prerequisites (tenant_id, course_id, prerequisite_course_id)
           VALUES (current_setting('app.tenant_id')::uuid, $1, $2)`,
          [courseId, requiredId],
        );
      } catch (error) {
        translateWriteError(error);
      }
      await audit(tx, tenantId, principal.userId, "academics.prerequisite_added", courseId);
      return { course_id: courseId, prerequisite_course_id: requiredId };
    });
  }

  @Post("semesters")
  @HttpCode(201)
  @RequirePermissions("academic.structure_manage")
  @UseGuards(RequestHeaderGuard)
  async createSemester(
    @Req() request: PrincipalRequest,
    @Body() body: Body,
  ): Promise<{ id: string }> {
    const principal = requirePrincipal(request);
    const yearId = uuidValue(textField(body, "academic_year_id", 40), "academic_year_id");
    const number = integerField(body, "number", 1, 12);
    const name = textField(body, "name", 100);
    const startsOn = dateField(body, "starts_on");
    const endsOn = dateField(body, "ends_on");
    const opensOn = dateField(body, "registration_opens_on");
    const closesOn = dateField(body, "registration_closes_on");
    const maxCredits = integerField(body, "max_credits", 1, 60);
    const tenantId = request.tenant?.id ?? "";
    try {
      return await withTenantTransaction(this.pool, tenantId, async (tx) => {
        const created = await tx.query<{ id: string }>(
          `INSERT INTO semesters (tenant_id, academic_year_id, number, name, starts_on, ends_on,
                                  registration_opens_on, registration_closes_on, max_credits)
           VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
          [yearId, number, name, startsOn, endsOn, opensOn, closesOn, maxCredits],
        );
        const id = created.rows[0]?.id ?? "";
        await audit(tx, tenantId, principal.userId, "academics.semester_created", id);
        return { id };
      });
    } catch (error) {
      translateWriteError(error);
    }
  }

  @Post("semesters/:id/status")
  @HttpCode(200)
  @RequirePermissions("academic.structure_manage")
  @UseGuards(RequestHeaderGuard)
  async updateSemester(
    @Req() request: PrincipalRequest,
    @Param("id") idRaw: string,
    @Body() body: Body,
  ): Promise<{ id: string; status: string }> {
    const principal = requirePrincipal(request);
    const id = uuidValue(idRaw);
    const status = textField(body, "status", 10);
    if (status !== "planned" && status !== "open" && status !== "closed") {
      throw new BadRequestException("status must be planned, open or closed");
    }
    const tenantId = request.tenant?.id ?? "";
    try {
      return await withTenantTransaction(this.pool, tenantId, async (tx) => {
        const updated = await tx.query<{ id: string; status: string }>(
          "UPDATE semesters SET status = $2 WHERE id = $1 RETURNING id, status",
          [id, status],
        );
        const row = updated.rows[0];
        if (row === undefined) throw new NotFoundException();
        await audit(tx, tenantId, principal.userId, "academics.semester_status_changed", id);
        return row;
      });
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      translateWriteError(error);
    }
  }

  @Post("offerings")
  @HttpCode(201)
  @RequirePermissions("academic.structure_manage")
  @UseGuards(RequestHeaderGuard)
  async createOffering(
    @Req() request: PrincipalRequest,
    @Body() body: Body,
  ): Promise<{ id: string }> {
    const principal = requirePrincipal(request);
    const semesterId = uuidValue(textField(body, "semester_id", 40), "semester_id");
    const courseId = uuidValue(textField(body, "course_id", 40), "course_id");
    const section = textField(body, "section_code", 8, SECTION);
    const capacity = integerField(body, "capacity", 0, 10000);
    const tenantId = request.tenant?.id ?? "";
    try {
      return await withTenantTransaction(this.pool, tenantId, async (tx) => {
        const created = await tx.query<{ id: string }>(
          `INSERT INTO course_offerings (tenant_id, semester_id, course_id, section_code, capacity)
           VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4) RETURNING id`,
          [semesterId, courseId, section, capacity],
        );
        const id = created.rows[0]?.id ?? "";
        await audit(tx, tenantId, principal.userId, "academics.offering_created", id);
        return { id };
      });
    } catch (error) {
      translateWriteError(error);
    }
  }

  @Get("programs/:id/curricula")
  @RequirePermissions("academic.read")
  async curricula(@Req() request: PrincipalRequest, @Param("id") idRaw: string) {
    const programId = uuidValue(idRaw);
    const tenantId = request.tenant?.id ?? "";
    return withTenantTransaction(this.pool, tenantId, async (tx) => {
      const program = await tx.query<Record<string, string | number>>(
        "SELECT id, code, name, degree, total_credits FROM programs WHERE id = $1",
        [programId],
      );
      if (program.rows[0] === undefined) throw new NotFoundException();
      const versions = await tx.query(
        `SELECT cv.id, cv.version_number, cv.status, cv.approved_at::text,
                (SELECT count(*)::int FROM curriculum_items ci WHERE ci.curriculum_version_id = cv.id) AS item_count,
                (SELECT COALESCE(sum(c.credits), 0)::int FROM curriculum_items ci
                   JOIN courses c ON c.id = ci.course_id WHERE ci.curriculum_version_id = cv.id) AS total_credits
           FROM curriculum_versions cv WHERE cv.program_id = $1 ORDER BY cv.version_number DESC`,
        [programId],
      );
      return { program: program.rows[0], versions: versions.rows };
    });
  }

  @Post("programs/:id/curricula")
  @HttpCode(201)
  @RequirePermissions("academic.structure_manage")
  @UseGuards(RequestHeaderGuard)
  async newCurriculum(
    @Req() request: PrincipalRequest,
    @Param("id") idRaw: string,
  ): Promise<{ id: string; version_number: number }> {
    const principal = requirePrincipal(request);
    const programId = uuidValue(idRaw);
    const tenantId = request.tenant?.id ?? "";
    try {
      return await withTenantTransaction(this.pool, tenantId, async (tx) => {
        const next = await tx.query<{ version_number: number }>(
          `SELECT COALESCE(max(version_number), 0) + 1 AS version_number
             FROM curriculum_versions WHERE program_id = $1`,
          [programId],
        );
        const number = next.rows[0]?.version_number ?? 1;
        const created = await tx.query<{ id: string }>(
          `INSERT INTO curriculum_versions (tenant_id, program_id, version_number)
           VALUES (current_setting('app.tenant_id')::uuid, $1, $2) RETURNING id`,
          [programId, number],
        );
        const id = created.rows[0]?.id ?? "";
        await audit(tx, tenantId, principal.userId, "academics.curriculum_created", id);
        return { id, version_number: number };
      });
    } catch (error) {
      translateWriteError(error);
    }
  }

  @Get("curricula/:id")
  @RequirePermissions("academic.read")
  async curriculum(@Req() request: PrincipalRequest, @Param("id") idRaw: string) {
    const id = uuidValue(idRaw);
    const tenantId = request.tenant?.id ?? "";
    return withTenantTransaction(this.pool, tenantId, async (tx) => {
      const head = await tx.query<Record<string, string | number | null>>(
        `SELECT cv.id, cv.version_number, cv.status, cv.approved_at::text, p.code AS program_code, p.name AS program_name,
                p.total_credits, p.id AS program_id
           FROM curriculum_versions cv JOIN programs p ON p.id = cv.program_id WHERE cv.id = $1`,
        [id],
      );
      const version = head.rows[0];
      if (version === undefined) throw new NotFoundException();
      const items = await tx.query(
        `SELECT ci.id, ci.semester_number, ci.kind, c.code, c.title, c.credits
           FROM curriculum_items ci JOIN courses c ON c.id = ci.course_id
          WHERE ci.curriculum_version_id = $1 ORDER BY ci.semester_number, c.code`,
        [id],
      );
      return { ...version, items: items.rows };
    });
  }

  @Post("curricula/:id/items")
  @HttpCode(201)
  @RequirePermissions("academic.structure_manage")
  @UseGuards(RequestHeaderGuard)
  async addCurriculumItem(
    @Req() request: PrincipalRequest,
    @Param("id") idRaw: string,
    @Body() body: Body,
  ): Promise<{ id: string }> {
    const principal = requirePrincipal(request);
    const versionId = uuidValue(idRaw);
    const courseId = uuidValue(textField(body, "course_id", 40), "course_id");
    const semester = integerField(body, "semester_number", 1, 12);
    const kind = textField(body, "kind", 10);
    if (!(KINDS as readonly string[]).includes(kind))
      throw new BadRequestException("kind must be core or elective");
    const tenantId = request.tenant?.id ?? "";
    try {
      return await withTenantTransaction(this.pool, tenantId, async (tx) => {
        const created = await tx.query<{ id: string }>(
          `INSERT INTO curriculum_items (tenant_id, curriculum_version_id, course_id, semester_number, kind)
           VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4) RETURNING id`,
          [versionId, courseId, semester, kind],
        );
        const id = created.rows[0]?.id ?? "";
        await audit(tx, tenantId, principal.userId, "academics.curriculum_item_added", versionId);
        return { id };
      });
    } catch (error) {
      translateWriteError(error);
    }
  }

  @Post("curricula/:id/items/:itemId/remove")
  @HttpCode(200)
  @RequirePermissions("academic.structure_manage")
  @UseGuards(RequestHeaderGuard)
  async removeCurriculumItem(
    @Req() request: PrincipalRequest,
    @Param("id") idRaw: string,
    @Param("itemId") itemRaw: string,
  ): Promise<{ removed: boolean }> {
    const principal = requirePrincipal(request);
    const versionId = uuidValue(idRaw);
    const itemId = uuidValue(itemRaw, "itemId");
    const tenantId = request.tenant?.id ?? "";
    try {
      return await withTenantTransaction(this.pool, tenantId, async (tx) => {
        const deleted = await tx.query(
          "DELETE FROM curriculum_items WHERE id = $1 AND curriculum_version_id = $2",
          [itemId, versionId],
        );
        if (deleted.rowCount === 0) throw new NotFoundException();
        await audit(tx, tenantId, principal.userId, "academics.curriculum_item_removed", versionId);
        return { removed: true };
      });
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      translateWriteError(error);
    }
  }

  /** draft -> submitted, or submitted -> draft when it is sent back for changes. */
  @Post("curricula/:id/transition")
  @HttpCode(200)
  @RequirePermissions("academic.structure_manage")
  @UseGuards(RequestHeaderGuard)
  async transitionCurriculum(
    @Req() request: PrincipalRequest,
    @Param("id") idRaw: string,
    @Body() body: Body,
  ): Promise<{ id: string; status: string }> {
    const principal = requirePrincipal(request);
    const id = uuidValue(idRaw);
    const to = textField(body, "to", 10);
    if (to !== "submitted" && to !== "draft") {
      throw new BadRequestException("to must be submitted or draft");
    }
    const tenantId = request.tenant?.id ?? "";
    try {
      return await withTenantTransaction(this.pool, tenantId, async (tx) => {
        const updated = await tx.query<{ id: string; status: string }>(
          "UPDATE curriculum_versions SET status = $2 WHERE id = $1 RETURNING id, status",
          [id, to],
        );
        const row = updated.rows[0];
        if (row === undefined) throw new NotFoundException();
        await audit(tx, tenantId, principal.userId, "academics.curriculum_status_changed", id);
        return row;
      });
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      translateWriteError(error);
    }
  }

  /**
   * Approves a submitted curriculum. The programme's previous approved version is superseded in the
   * same transaction, so only one version is approved at a time.
   */
  @Post("curricula/:id/approve")
  @HttpCode(200)
  @RequirePermissions("academic.curriculum_approve")
  @UseGuards(RequestHeaderGuard)
  async approveCurriculum(
    @Req() request: PrincipalRequest,
    @Param("id") idRaw: string,
    @Body() body: Body,
  ): Promise<{ id: string; status: string }> {
    const principal = requirePrincipal(request);
    const id = uuidValue(idRaw);
    const reason = optionalReason(body) || "curriculum approved";
    const tenantId = request.tenant?.id ?? "";
    try {
      return await withTenantTransaction(this.pool, tenantId, async (tx) => {
        const target = await tx.query<{ program_id: string; status: string }>(
          "SELECT program_id, status FROM curriculum_versions WHERE id = $1 FOR UPDATE",
          [id],
        );
        const version = target.rows[0];
        if (version === undefined) throw new NotFoundException();
        if (version.status !== "submitted") {
          throw new UnprocessableEntityException("only a submitted curriculum can be approved");
        }
        await setActor(tx, principal.userId, reason);
        await tx.query(
          `UPDATE curriculum_versions SET status = 'superseded'
            WHERE program_id = $1 AND status = 'approved'`,
          [version.program_id],
        );
        const approved = await tx.query<{ id: string; status: string }>(
          `UPDATE curriculum_versions SET status = 'approved', approved_by = $2, approved_at = now()
            WHERE id = $1 RETURNING id, status`,
          [id, principal.userId],
        );
        await audit(tx, tenantId, principal.userId, "academics.curriculum_approved", id);
        return approved.rows[0] ?? { id, status: "approved" };
      });
    } catch (error) {
      if (error instanceof NotFoundException || error instanceof UnprocessableEntityException)
        throw error;
      translateWriteError(error);
    }
  }

  /** Records a course a student has completed. Prerequisite checks read these records. */
  @Post("students/:id/completions")
  @HttpCode(201)
  @RequirePermissions("academic.registration_manage")
  @UseGuards(RequestHeaderGuard)
  async addCompletion(
    @Req() request: PrincipalRequest,
    @Param("id") idRaw: string,
    @Body() body: Body,
  ): Promise<{ id: string }> {
    const principal = requirePrincipal(request);
    const studentId = uuidValue(idRaw);
    const courseId = uuidValue(textField(body, "course_id", 40), "course_id");
    const completedOn = dateField(body, "completed_on");
    const tenantId = request.tenant?.id ?? "";
    try {
      return await withTenantTransaction(this.pool, tenantId, async (tx) => {
        const created = await tx.query<{ id: string }>(
          `INSERT INTO student_course_completions (tenant_id, student_id, course_id, completed_on)
           VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3) RETURNING id`,
          [studentId, courseId, completedOn],
        );
        const id = created.rows[0]?.id ?? "";
        await audit(tx, tenantId, principal.userId, "academics.completion_recorded", studentId);
        return { id };
      });
    } catch (error) {
      translateWriteError(error);
    }
  }

  @Get("registrations")
  @RequirePermissions("academic.read")
  async registrations(
    @Req() request: PrincipalRequest,
    @Query("student_id") studentRaw: string | undefined,
  ) {
    const studentId = uuidValue(studentRaw ?? "", "student_id");
    const tenantId = request.tenant?.id ?? "";
    return withTenantTransaction(this.pool, tenantId, async (tx) => {
      const rows = await tx.query(
        `SELECT r.id, r.status, r.credits, r.created_at::text, r.decided_at::text, o.id AS offering_id,
                o.section_code, c.code AS course_code, c.title, s.name AS semester_name, s.id AS semester_id,
                s.registration_opens_on::text, s.registration_closes_on::text,
                (CURRENT_DATE BETWEEN s.registration_opens_on AND s.registration_closes_on) AS window_open
           FROM course_registrations r
           JOIN course_offerings o ON o.id = r.course_offering_id
           JOIN courses c ON c.id = o.course_id
           JOIN semesters s ON s.id = o.semester_id
          WHERE r.student_id = $1 ORDER BY s.starts_on DESC, c.code`,
        [studentId],
      );
      const history = await tx.query(
        `SELECT h.course_registration_id, h.from_status, h.to_status, h.reason, h.occurred_at::text
           FROM course_registration_history h
           JOIN course_registrations r ON r.id = h.course_registration_id
          WHERE r.student_id = $1 ORDER BY h.occurred_at DESC LIMIT 200`,
        [studentId],
      );
      return { registrations: rows.rows, history: history.rows };
    });
  }

  /**
   * Registers an active student for an open section. Checks, inside locked rows: the registration
   * window, section capacity, the semester credit limit, one section per course per semester, and
   * the prerequisites recorded for the student.
   */
  @Post("registrations")
  @HttpCode(201)
  @RequirePermissions("academic.registration_manage")
  @UseGuards(RequestHeaderGuard)
  async register(
    @Req() request: PrincipalRequest,
    @Body() body: Body,
  ): Promise<{ id: string; status: string }> {
    const principal = requirePrincipal(request);
    const studentId = uuidValue(textField(body, "student_id", 40), "student_id");
    const offeringId = uuidValue(textField(body, "course_offering_id", 40), "course_offering_id");
    const tenantId = request.tenant?.id ?? "";
    return withTenantTransaction(this.pool, tenantId, async (tx) => {
      const student = await tx.query<{ status: string }>(
        "SELECT status FROM students WHERE id = $1 FOR UPDATE",
        [studentId],
      );
      if (student.rows[0] === undefined) throw new NotFoundException("student not found");
      if (student.rows[0].status !== "ACTIVE") {
        throw new UnprocessableEntityException("only an active student can register for courses");
      }

      const offering = await tx.query<{
        course_id: string;
        capacity: number;
        status: string;
        semester_id: string;
        credits: number;
        max_credits: number;
        opens: string;
        closes: string;
        semester_status: string;
        code: string;
      }>(
        `SELECT o.course_id, o.capacity, o.status, o.semester_id, c.credits, s.max_credits,
                s.registration_opens_on::text AS opens, s.registration_closes_on::text AS closes,
                s.status AS semester_status, c.code
           FROM course_offerings o
           JOIN courses c ON c.id = o.course_id
           JOIN semesters s ON s.id = o.semester_id
          WHERE o.id = $1 FOR UPDATE OF o`,
        [offeringId],
      );
      const section = offering.rows[0];
      if (section === undefined) throw new NotFoundException("section not found");
      if (section.status !== "open" || section.semester_status !== "open") {
        throw new UnprocessableEntityException("this section is not open for registration");
      }
      const inWindow = await tx.query<{ open: boolean }>(
        "SELECT (CURRENT_DATE BETWEEN $1::date AND $2::date) AS open",
        [section.opens, section.closes],
      );
      if (inWindow.rows[0]?.open !== true) {
        throw new UnprocessableEntityException("registration for this semester is not open today");
      }

      const dup = await tx.query(
        `SELECT 1 FROM course_registrations r
           JOIN course_offerings o ON o.id = r.course_offering_id
          WHERE r.student_id = $1 AND o.semester_id = $2 AND o.course_id = $3 AND r.status <> 'dropped'`,
        [studentId, section.semester_id, section.course_id],
      );
      if (dup.rowCount !== 0) {
        throw new ConflictException(
          "the student is already registered for this course this semester",
        );
      }

      const seats = await tx.query<{ taken: number }>(
        "SELECT count(*)::int AS taken FROM course_registrations WHERE course_offering_id = $1 AND status <> 'dropped'",
        [offeringId],
      );
      if ((seats.rows[0]?.taken ?? 0) >= section.capacity) {
        throw new UnprocessableEntityException("this section is full");
      }

      const load = await tx.query<{ credits: number }>(
        `SELECT COALESCE(sum(r.credits), 0)::int AS credits FROM course_registrations r
           JOIN course_offerings o ON o.id = r.course_offering_id
          WHERE r.student_id = $1 AND o.semester_id = $2 AND r.status <> 'dropped'`,
        [studentId, section.semester_id],
      );
      if ((load.rows[0]?.credits ?? 0) + section.credits > section.max_credits) {
        throw new UnprocessableEntityException(
          `this would go over the ${String(section.max_credits)}-credit limit for the semester`,
        );
      }

      const missing = await tx.query<{ code: string }>(
        `SELECT p.code FROM course_prerequisites cp
           JOIN courses p ON p.id = cp.prerequisite_course_id
          WHERE cp.course_id = $1
            AND NOT EXISTS (SELECT 1 FROM student_course_completions sc
                             WHERE sc.student_id = $2 AND sc.course_id = cp.prerequisite_course_id)
          ORDER BY p.code`,
        [section.course_id, studentId],
      );
      if (missing.rows.length > 0) {
        const codes = missing.rows.map((row) => row.code).join(", ");
        throw new UnprocessableEntityException(`prerequisites not completed: ${codes}`);
      }

      try {
        await setActor(tx, principal.userId, "registration requested");
        const created = await tx.query<{ id: string; status: string }>(
          `INSERT INTO course_registrations (tenant_id, student_id, course_offering_id, credits, requested_by)
           VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4) RETURNING id, status`,
          [studentId, offeringId, section.credits, principal.userId],
        );
        await audit(tx, tenantId, principal.userId, "academics.registration_requested", studentId);
        return created.rows[0] ?? { id: "", status: "pending" };
      } catch (error) {
        translateWriteError(error);
      }
    });
  }

  @Post("registrations/:id/approve")
  @HttpCode(200)
  @RequirePermissions("academic.registration_manage")
  @UseGuards(RequestHeaderGuard)
  async approveRegistration(
    @Req() request: PrincipalRequest,
    @Param("id") idRaw: string,
    @Body() body: Body,
  ): Promise<{ id: string; status: string }> {
    return this.changeRegistration(
      request,
      idRaw,
      body,
      "approved",
      "academics.registration_approved",
    );
  }

  @Post("registrations/:id/drop")
  @HttpCode(200)
  @RequirePermissions("academic.registration_manage")
  @UseGuards(RequestHeaderGuard)
  async dropRegistration(
    @Req() request: PrincipalRequest,
    @Param("id") idRaw: string,
    @Body() body: Body,
  ): Promise<{ id: string; status: string }> {
    return this.changeRegistration(
      request,
      idRaw,
      body,
      "dropped",
      "academics.registration_dropped",
    );
  }

  private async changeRegistration(
    request: PrincipalRequest,
    idRaw: string,
    body: Body,
    to: "approved" | "dropped",
    action: string,
  ): Promise<{ id: string; status: string }> {
    const principal = requirePrincipal(request);
    const id = uuidValue(idRaw);
    const reason =
      optionalReason(body) ||
      (to === "approved" ? "registration approved" : "registration dropped");
    const tenantId = request.tenant?.id ?? "";
    return withTenantTransaction(this.pool, tenantId, async (tx) => {
      const current = await tx.query<{ status: string; opens: string; closes: string }>(
        `SELECT r.status, s.registration_opens_on::text AS opens, s.registration_closes_on::text AS closes
           FROM course_registrations r
           JOIN course_offerings o ON o.id = r.course_offering_id
           JOIN semesters s ON s.id = o.semester_id
          WHERE r.id = $1 FOR UPDATE OF r`,
        [id],
      );
      const row = current.rows[0];
      if (row === undefined) throw new NotFoundException();
      if (to === "dropped") {
        const open = await tx.query<{ open: boolean }>(
          "SELECT (CURRENT_DATE BETWEEN $1::date AND $2::date) AS open",
          [row.opens, row.closes],
        );
        if (open.rows[0]?.open !== true) {
          throw new UnprocessableEntityException(
            "a registration can be dropped only in the registration window",
          );
        }
      }
      try {
        await setActor(tx, principal.userId, reason);
        const updated = await tx.query<{ id: string; status: string }>(
          `UPDATE course_registrations SET status = $2,
                  decided_by = $3, decided_at = CASE WHEN $2 = 'approved' THEN now() ELSE decided_at END
            WHERE id = $1 RETURNING id, status`,
          [id, to, principal.userId],
        );
        await audit(tx, tenantId, principal.userId, action, id);
        return updated.rows[0] ?? { id, status: to };
      } catch (error) {
        translateWriteError(error);
      }
    });
  }
}

function requirePrincipal(request: PrincipalRequest): { userId: string } {
  const principal = request.principal;
  if (principal === undefined) throw new BadRequestException("sign in required");
  return { userId: principal.userId };
}
