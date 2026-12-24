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
 * Admissions write routes. Each one needs a signed-in user with the matching permission and the
 * X-ERP-Request header (see RequestHeaderGuard).
 *
 * Validation here is only for shape. Business rules (allowed status changes, the submission
 * window, one open application per applicant) are enforced by the database, so every route
 * gets the same rules. Each change records the acting user and an audit event.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SESSION_CODE = /^[A-Z0-9][A-Z0-9_-]{1,31}$/;
const ACADEMIC_YEAR_CODE = /^[0-9]{4}-[0-9]{2}$/;
const CURRENCY = /^[A-Z]{3}$/;
const STATUS_CODE = /^[A-Z][A-Z_]{1,40}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

type Body = Record<string, unknown>;

function requireText(body: Body, key: string, max: number, pattern?: RegExp): string {
  const value = body[key];
  if (typeof value !== "string") throw new BadRequestException(`${key} is required`);
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > max) {
    throw new BadRequestException(`${key} must be 1 to ${String(max)} characters`);
  }
  if (pattern !== undefined && !pattern.test(trimmed)) {
    throw new BadRequestException(`${key} is not in the expected format`);
  }
  return trimmed;
}

function requireDate(body: Body, key: string): string {
  const value = requireText(body, key, 10);
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!ISO_DATE.test(value) || Number.isNaN(parsed.getTime())) {
    throw new BadRequestException(`${key} must be a date in YYYY-MM-DD form`);
  }
  return value;
}

function requireUuid(value: string): string {
  if (!UUID.test(value)) throw new BadRequestException("id must be a UUID");
  return value.toLowerCase();
}

interface DatabaseError {
  code?: string;
  constraint?: string;
  message: string;
}

/**
 * Translates a database failure into a response. Constraint violations get a generic message
 * (the constraint names are internal). Rule messages raised by our own triggers are shown,
 * because they describe the business rule that was broken.
 */
function translateWriteError(error: unknown): never {
  const db = error as DatabaseError;
  if (db.code === "23505") {
    throw new UnprocessableEntityException("a record with this code already exists");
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
  targetType: string,
  targetId: string,
): Promise<void> {
  await tx.query(
    `INSERT INTO institution_audit_events (tenant_id, actor_user_id, action, target_type, target_id, outcome)
     VALUES ($1, $2, $3, $4, $5, 'success')`,
    [tenantId, actorUserId, action, targetType, targetId],
  );
}

/** Sets the actor and reason that database history triggers record for this transaction. */
async function setActor(tx: PoolClient, userId: string, reason: string): Promise<void> {
  await tx.query("SELECT set_config('app.actor_user_id', $1, true)", [userId]);
  await tx.query("SELECT set_config('app.change_reason', $1, true)", [reason]);
}

@Controller("v1/admissions")
@UseGuards(TenantGuard, PrincipalGuard, PermissionGuard, RequestHeaderGuard)
export class AdmissionsActionsController {
  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {}

  /** Status codes and whether each one is terminal. Used to build the review form. */
  @Get("statuses")
  @RequirePermissions("admissions.application_read")
  async statuses(
    @Req() request: PrincipalRequest,
  ): Promise<{ items: Array<{ code: string; is_terminal: boolean }> }> {
    const tenantId = request.tenant?.id ?? "";
    return withTenantTransaction(this.pool, tenantId, async (tx) => {
      const result = await tx.query<{ code: string; is_terminal: boolean }>(
        "SELECT code, is_terminal FROM admission_statuses ORDER BY code",
      );
      return { items: result.rows };
    });
  }

  /** Creates an admission session in draft. Opening it is a separate, later change. */
  @Post("sessions")
  @HttpCode(201)
  @RequirePermissions("admissions.session_manage")
  async createSession(
    @Req() request: PrincipalRequest,
    @Body() body: Body,
  ): Promise<{ id: string; code: string; name: string; status: string }> {
    const principal = request.principal;
    if (principal === undefined) throw new BadRequestException();
    const input = {
      academicYear: requireText(body, "academic_year_code", 32, ACADEMIC_YEAR_CODE),
      code: requireText(body, "code", 32, SESSION_CODE),
      name: requireText(body, "name", 200),
      currency: requireText(body, "currency", 3, CURRENCY),
      opens: requireDate(body, "application_opens_on"),
      closes: requireDate(body, "application_closes_on"),
    };
    if (input.opens > input.closes) {
      throw new BadRequestException(
        "application_opens_on must be on or before application_closes_on",
      );
    }

    try {
      return await withTenantTransaction(this.pool, principal.tenantId, async (tx) => {
        await setActor(tx, principal.userId, "admission session created");
        const created = await tx.query<{ id: string; code: string; name: string; status: string }>(
          `INSERT INTO admission_sessions
             (tenant_id, academic_year_id, code, name, status, currency, application_opens_on, application_closes_on)
           SELECT $1, y.id, $2, $3, 'draft', $4, $5, $6
             FROM academic_years y
            WHERE y.tenant_id = $1 AND y.code = $7
           RETURNING id, code, name, status`,
          [
            principal.tenantId,
            input.code,
            input.name,
            input.currency,
            input.opens,
            input.closes,
            input.academicYear,
          ],
        );
        const row = created.rows[0];
        if (row === undefined) {
          throw new UnprocessableEntityException("the academic year does not exist");
        }
        await audit(
          tx,
          principal.tenantId,
          principal.userId,
          "admissions.session_created",
          "admission_session",
          row.id,
        );
        return row;
      });
    } catch (error) {
      translateWriteError(error);
    }
  }

  /**
   * Moves an application to another status. The database checks that the move is allowed,
   * records it in the history with the acting user and reason, and rejects anything else.
   */
  @Patch("applications/:id/status")
  @RequirePermissions("admissions.application_review")
  async changeApplicationStatus(
    @Req() request: PrincipalRequest,
    @Param("id") idParam: string,
    @Body() body: Body,
  ): Promise<{ id: string; application_number: string; status: string }> {
    const principal = request.principal;
    if (principal === undefined) throw new BadRequestException();
    const id = requireUuid(idParam);
    const status = requireText(body, "status", 41, STATUS_CODE);
    const reason = body.reason === undefined ? "staff review" : requireText(body, "reason", 500);

    try {
      return await withTenantTransaction(this.pool, principal.tenantId, async (tx) => {
        await setActor(tx, principal.userId, reason);
        const updated = await tx.query<{ id: string; application_number: string; status: string }>(
          `UPDATE admission_applications
              SET status = $2
            WHERE id = $1
        RETURNING id, application_number, status`,
          [id, status],
        );
        const row = updated.rows[0];
        if (row === undefined) throw new NotFoundException();
        await audit(
          tx,
          principal.tenantId,
          principal.userId,
          "admissions.application_status_changed",
          "admission_application",
          row.id,
        );
        return row;
      });
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      translateWriteError(error);
    }
  }
}
