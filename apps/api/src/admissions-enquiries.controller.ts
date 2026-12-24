import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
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
 * Enquiry and lead routes: list, create (online or walk-in), and update (status, follow-up date,
 * counsellor assignment, internal notes). Reads need admissions.enquiry_read; writes need
 * admissions.enquiry_manage and the X-ERP-Request header. Every write is audited.
 *
 * Shape is checked here. The allowed sources and statuses are also enforced by the database.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MOBILE = /^[+0-9][0-9 -]{6,19}$/;

const SOURCES = [
  "website",
  "walk_in",
  "referral",
  "education_fair",
  "social_media",
  "advertisement",
  "counsellor",
  "other",
] as const;
const STATUSES = ["new", "contacted", "interested", "converted", "lost"] as const;

type Body = Record<string, unknown>;

interface EnquiryRow {
  id: string;
  first_name: string;
  last_name: string;
  email: string | null;
  mobile: string | null;
  source: string;
  status: string;
  follow_up_on: string | null;
  counsellor_membership_id: string | null;
  admission_session_code: string | null;
  internal_notes: string;
  created_at: string;
}

function optionalText(body: Body, key: string, max: number): string | null {
  const value = body[key];
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.trim().length > max) {
    throw new BadRequestException(`${key} must be at most ${String(max)} characters`);
  }
  return value.trim();
}

function requireText(body: Body, key: string, max: number): string {
  const value = optionalText(body, key, max);
  if (value === null) throw new BadRequestException(`${key} is required`);
  return value;
}

function optionalDate(body: Body, key: string): string | null {
  const value = optionalText(body, key, 10);
  if (value === null) return null;
  if (!ISO_DATE.test(value) || Number.isNaN(new Date(`${value}T00:00:00Z`).getTime())) {
    throw new BadRequestException(`${key} must be a date in YYYY-MM-DD form`);
  }
  return value;
}

function optionalUuid(body: Body, key: string): string | null | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value !== "string" || !UUID.test(value)) {
    throw new BadRequestException(`${key} must be a UUID`);
  }
  return value.toLowerCase();
}

function pageNumber(raw: string | undefined, fallback: number, max: number): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new BadRequestException(`value must be an integer from 0 to ${String(max)}`);
  }
  return value;
}

function translateWriteError(error: unknown): never {
  const db = error as { code?: string; constraint?: string; message: string };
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
     VALUES ($1, $2, $3, 'admission_enquiry', $4, 'success')`,
    [tenantId, actorUserId, action, targetId],
  );
}

@Controller("v1/admissions/enquiries")
@UseGuards(TenantGuard, PrincipalGuard, PermissionGuard)
export class AdmissionsEnquiriesController {
  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {}

  /** Enquiries for the institution, newest first. Optional status filter and paging. */
  @Get()
  @RequirePermissions("admissions.enquiry_read")
  async list(
    @Req() request: PrincipalRequest,
    @Query("status") status: string | undefined,
    @Query("limit") limitRaw: string | undefined,
    @Query("offset") offsetRaw: string | undefined,
  ): Promise<{ items: EnquiryRow[]; total: number; limit: number; offset: number }> {
    const tenantId = request.tenant?.id ?? "";
    const limit = pageNumber(limitRaw, 25, 100);
    const offset = pageNumber(offsetRaw, 0, 1_000_000);
    if (status !== undefined && !(STATUSES as readonly string[]).includes(status)) {
      throw new BadRequestException("status is not a known enquiry status");
    }
    const filter = status ?? null;
    return withTenantTransaction(this.pool, tenantId, async (tx) => {
      const rows = await tx.query<EnquiryRow>(
        `SELECT e.id, e.first_name, e.last_name, e.email, e.mobile, e.source, e.status,
                e.follow_up_on::text AS follow_up_on, e.counsellor_membership_id,
                s.code AS admission_session_code, e.internal_notes, e.created_at::text AS created_at
           FROM admission_enquiries e
           LEFT JOIN admission_sessions s ON s.id = e.admission_session_id AND s.tenant_id = e.tenant_id
          WHERE ($1::text IS NULL OR e.status = $1)
          ORDER BY e.created_at DESC, e.id
          LIMIT $2 OFFSET $3`,
        [filter, limit, offset],
      );
      const total = await tx.query<{ n: string }>(
        "SELECT count(*)::text AS n FROM admission_enquiries WHERE ($1::text IS NULL OR status = $1)",
        [filter],
      );
      return {
        items: rows.rows,
        total: Number(total.rows[0]?.n ?? "0"),
        limit,
        offset,
      };
    });
  }

  /** Creates an enquiry. Online and walk-in enquiries use the same route; source says which. */
  @Post()
  @HttpCode(201)
  @RequirePermissions("admissions.enquiry_manage")
  @UseGuards(RequestHeaderGuard)
  async create(
    @Req() request: PrincipalRequest,
    @Body() body: Body,
  ): Promise<{ id: string; status: string }> {
    const principal = request.principal;
    if (principal === undefined) throw new BadRequestException();
    const firstName = requireText(body, "first_name", 100);
    const lastName = requireText(body, "last_name", 100);
    const email = optionalText(body, "email", 254)?.toLowerCase() ?? null;
    const mobile = optionalText(body, "mobile", 20);
    if (email === null && mobile === null) {
      throw new BadRequestException("an email address or a mobile number is required");
    }
    if (email !== null && !EMAIL.test(email)) throw new BadRequestException("email is not valid");
    if (mobile !== null && !MOBILE.test(mobile))
      throw new BadRequestException("mobile is not valid");
    const source = requireText(body, "source", 30);
    if (!(SOURCES as readonly string[]).includes(source)) {
      throw new BadRequestException("source is not a known enquiry source");
    }
    const sessionId = optionalUuid(body, "admission_session_id") ?? null;
    const followUp = optionalDate(body, "follow_up_on");
    const notes = optionalText(body, "internal_notes", 10000) ?? "";
    const tenantId = request.tenant?.id ?? "";
    const actor = principal.userId;

    try {
      return await withTenantTransaction(this.pool, tenantId, async (tx) => {
        const result = await tx.query<{ id: string; status: string }>(
          `INSERT INTO admission_enquiries
             (tenant_id, admission_session_id, first_name, last_name, email, mobile, source,
              follow_up_on, internal_notes)
           VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id, status`,
          [sessionId, firstName, lastName, email, mobile, source, followUp, notes],
        );
        const row = result.rows[0];
        if (row === undefined) throw new Error("enquiry insert returned no row");
        await audit(tx, tenantId, actor, "admissions.enquiry_created", row.id);
        return row;
      });
    } catch (error) {
      translateWriteError(error);
    }
  }

  /** One enquiry, used to start an application from it. */
  @Get(":id")
  @RequirePermissions("admissions.enquiry_read")
  async detail(
    @Req() request: PrincipalRequest,
    @Param("id") idRaw: string,
  ): Promise<{
    id: string;
    first_name: string;
    last_name: string;
    email: string | null;
    mobile: string | null;
    status: string;
    admission_session_id: string | null;
  }> {
    if (!UUID.test(idRaw)) throw new BadRequestException("id must be a UUID");
    const tenantId = request.tenant?.id ?? "";
    return withTenantTransaction(this.pool, tenantId, async (tx) => {
      const result = await tx.query<{
        id: string;
        first_name: string;
        last_name: string;
        email: string | null;
        mobile: string | null;
        status: string;
        admission_session_id: string | null;
      }>(
        `SELECT id, first_name, last_name, email, mobile, status, admission_session_id::text AS admission_session_id
           FROM admission_enquiries WHERE id = $1`,
        [idRaw.toLowerCase()],
      );
      const row = result.rows[0];
      if (row === undefined) throw new NotFoundException();
      return row;
    });
  }

  /** Updates an enquiry: status, follow-up date, counsellor, or internal notes. */
  @Patch(":id")
  @RequirePermissions("admissions.enquiry_manage")
  @UseGuards(RequestHeaderGuard)
  async update(
    @Req() request: PrincipalRequest,
    @Param("id") idRaw: string,
    @Body() body: Body,
  ): Promise<{ id: string; status: string }> {
    const principal = request.principal;
    if (principal === undefined) throw new BadRequestException();
    if (!UUID.test(idRaw)) throw new BadRequestException("id must be a UUID");
    const id = idRaw.toLowerCase();

    const status = optionalText(body, "status", 20);
    if (status !== null && !(STATUSES as readonly string[]).includes(status)) {
      throw new BadRequestException("status is not a known enquiry status");
    }
    const followUpRaw = body["follow_up_on"];
    const followUp = followUpRaw === null ? null : optionalDate(body, "follow_up_on");
    const counsellor = optionalUuid(body, "counsellor_membership_id");
    const notes = optionalText(body, "internal_notes", 10000);
    if (
      status === null &&
      followUpRaw === undefined &&
      counsellor === undefined &&
      notes === null
    ) {
      throw new BadRequestException("nothing to change");
    }

    const tenantId = request.tenant?.id ?? "";
    const actor = principal.userId;
    try {
      return await withTenantTransaction(this.pool, tenantId, async (tx) => {
        const result = await tx.query<{ id: string; status: string }>(
          `UPDATE admission_enquiries SET
             status = COALESCE($2, status),
             follow_up_on = CASE WHEN $3::boolean THEN $4::date ELSE follow_up_on END,
             counsellor_membership_id = CASE WHEN $5::boolean THEN $6::uuid ELSE counsellor_membership_id END,
             internal_notes = COALESCE($7, internal_notes)
           WHERE id = $1
           RETURNING id, status`,
          [
            id,
            status,
            followUpRaw !== undefined,
            followUp,
            counsellor !== undefined,
            counsellor ?? null,
            notes,
          ],
        );
        const row = result.rows[0];
        if (row === undefined) throw new NotFoundException();
        await audit(tx, tenantId, actor, "admissions.enquiry_updated", row.id);
        return row;
      });
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      translateWriteError(error);
    }
  }
}
