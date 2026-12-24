import {
  BadRequestException,
  Body,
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
 * Programmes (admission offerings): a course offered in one admission session, at one campus and
 * department. Applicants choose from these. Reads need admissions.application_read; creating one
 * needs admissions.session_manage, the same permission that sets up sessions.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CODE = /^[A-Z0-9][A-Z0-9_-]{1,31}$/;
const DEPARTMENT_CODE = /^[A-Z0-9][A-Z0-9_-]{0,31}$/;
const LEVELS = [
  "undergraduate",
  "postgraduate",
  "diploma",
  "certificate",
  "doctoral",
  "professional",
  "vocational",
] as const;
const SELECTION = ["merit", "entrance_exam", "interview", "combined", "manual"] as const;

type Body = Record<string, unknown>;

interface OfferingRow {
  id: string;
  admission_session_id: string;
  session_code: string;
  code: string;
  name: string;
  program_level: string;
  selection_method: string;
  seats_total: number;
  application_fee_minor: string;
  status: string;
  campus_code: string;
  department_code: string;
}

function text(body: Body, key: string, max: number): string {
  const value = body[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new BadRequestException(`${key} is required`);
  }
  if (value.trim().length > max) {
    throw new BadRequestException(`${key} must be at most ${String(max)} characters`);
  }
  return value.trim();
}

function integer(
  body: Body,
  key: string,
  min: number,
  max: number,
  fallback: number | null,
): number {
  const value = body[key];
  if (value === undefined && fallback !== null) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new BadRequestException(
      `${key} must be a whole number from ${String(min)} to ${String(max)}`,
    );
  }
  return value;
}

function choice<T extends string>(body: Body, key: string, allowed: readonly T[], fallback: T): T {
  const value = body[key];
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    throw new BadRequestException(`${key} is not a known value`);
  }
  return value as T;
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
     VALUES ($1, $2, $3, 'admission_offering', $4, 'success')`,
    [tenantId, actor, action, targetId],
  );
}

@Controller("v1/admissions")
@UseGuards(TenantGuard, PrincipalGuard, PermissionGuard)
export class AdmissionsOfferingsController {
  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {}

  /** Programmes, optionally for one session. Newest session first, then by code. */
  @Get("offerings")
  @RequirePermissions("admissions.application_read")
  async list(
    @Req() request: PrincipalRequest,
    @Query("session_id") sessionRaw: string | undefined,
  ): Promise<{ items: OfferingRow[] }> {
    if (sessionRaw !== undefined && !UUID.test(sessionRaw)) {
      throw new BadRequestException("session_id must be a UUID");
    }
    const sessionId = sessionRaw === undefined ? null : sessionRaw.toLowerCase();
    const tenantId = request.tenant?.id ?? "";
    return withTenantTransaction(this.pool, tenantId, async (tx) => {
      const rows = await tx.query<OfferingRow>(
        `SELECT o.id, o.admission_session_id, s.code AS session_code, o.code, o.name, o.program_level,
                o.selection_method, o.seats_total, o.application_fee_minor::text AS application_fee_minor,
                o.status, c.code AS campus_code, d.code AS department_code
           FROM admission_offerings o
           JOIN admission_sessions s ON s.id = o.admission_session_id AND s.tenant_id = o.tenant_id
           JOIN campuses c ON c.id = o.campus_id AND c.tenant_id = o.tenant_id
           JOIN departments d ON d.id = o.department_id AND d.tenant_id = o.tenant_id
          WHERE ($1::uuid IS NULL OR o.admission_session_id = $1)
          ORDER BY s.code DESC, o.code`,
        [sessionId],
      );
      return { items: rows.rows };
    });
  }

  /**
   * Adds a programme to a session. The campus and department must already exist (the seed
   * creates the first ones). The new programme starts as a draft unless asked to open it.
   */
  @Post("sessions/:id/offerings")
  @HttpCode(201)
  @RequirePermissions("admissions.session_manage")
  @UseGuards(RequestHeaderGuard)
  async create(
    @Req() request: PrincipalRequest,
    @Param("id") sessionRaw: string,
    @Body() body: Body,
  ): Promise<{ id: string; code: string; status: string }> {
    const principal = request.principal;
    if (principal === undefined) throw new BadRequestException();
    if (!UUID.test(sessionRaw)) throw new BadRequestException("id must be a UUID");
    const sessionId = sessionRaw.toLowerCase();
    const campusCode = text(body, "campus_code", 32);
    const departmentCode = text(body, "department_code", 32);
    if (!DEPARTMENT_CODE.test(departmentCode))
      throw new BadRequestException("department_code is not valid");
    const code = text(body, "code", 32);
    if (!CODE.test(code))
      throw new BadRequestException("code must be 2 to 32 capital letters, digits, _ or -");
    const name = text(body, "name", 200);
    const level = choice(body, "program_level", LEVELS, "undergraduate");
    const selection = choice(body, "selection_method", SELECTION, "merit");
    const seats = integer(body, "seats_total", 0, 100000, null);
    const fee = integer(body, "application_fee_minor", 0, 100_000_000, 0);
    const status = body["status"] === "open" ? "open" : "draft";

    const tenantId = request.tenant?.id ?? "";
    const actor = principal.userId;
    return withTenantTransaction(this.pool, tenantId, async (tx) => {
      const place = await tx.query<{ campus_id: string; department_id: string }>(
        `SELECT c.id AS campus_id, d.id AS department_id
           FROM campuses c JOIN departments d ON d.campus_id = c.id AND d.tenant_id = c.tenant_id
          WHERE c.code = $1 AND d.code = $2`,
        [campusCode, departmentCode],
      );
      const found = place.rows[0];
      if (found === undefined) {
        throw new UnprocessableEntityException("no campus and department match those codes");
      }
      const session = await tx.query<{ id: string }>(
        "SELECT id FROM admission_sessions WHERE id = $1",
        [sessionId],
      );
      if (session.rows.length === 0) throw new NotFoundException();

      try {
        const inserted = await tx.query<{ id: string; code: string; status: string }>(
          `INSERT INTO admission_offerings
             (tenant_id, admission_session_id, campus_id, department_id, code, name, program_level,
              selection_method, seats_total, application_fee_minor, status)
           VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           RETURNING id, code, status`,
          [
            sessionId,
            found.campus_id,
            found.department_id,
            code,
            name,
            level,
            selection,
            seats,
            fee,
            status,
          ],
        );
        const row = inserted.rows[0];
        if (row === undefined) throw new Error("offering insert returned no row");
        await audit(tx, tenantId, actor, "admissions.offering_created", row.id);
        return row;
      } catch (error) {
        const db = error as { code?: string };
        if (db.code === "23505") {
          throw new UnprocessableEntityException(
            "a programme with this code already exists in this session",
          );
        }
        throw error;
      }
    });
  }
}
