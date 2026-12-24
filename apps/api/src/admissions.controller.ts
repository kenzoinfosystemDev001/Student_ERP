import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { withTenantTransaction } from "@erp/database";
import type { Pool, PoolClient } from "pg";
import { DATABASE_POOL } from "./database.js";
import {
  PermissionGuard,
  PrincipalGuard,
  RequirePermissions,
  type PrincipalRequest,
} from "./auth/auth.guards.js";
import { TenantGuard, type TenantRequest } from "./tenant.guard.js";

/**
 * Admissions and student views. They run through withTenantTransaction, so row-level security
 * limits every row to the institution that owns the host. Each route needs a signed-in user with
 * the matching permission.
 *
 * Lists expose only non-personal fields: no applicant names, contact details or dates of birth.
 */

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

export interface Page {
  limit: number;
  offset: number;
}

export interface Paged<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

/** Validates pagination query parameters. Rejects anything that is not a whole number in range. */
export function parsePage(limit: string | undefined, offset: string | undefined): Page {
  const size = limit === undefined ? DEFAULT_PAGE_SIZE : Number(limit);
  const start = offset === undefined ? 0 : Number(offset);
  if (!Number.isInteger(size) || size < 1 || size > MAX_PAGE_SIZE) {
    throw new BadRequestException(
      `limit must be a whole number from 1 to ${String(MAX_PAGE_SIZE)}`,
    );
  }
  if (!Number.isInteger(start) || start < 0 || start > 10_000_000) {
    throw new BadRequestException("offset must be a whole number of zero or more");
  }
  return { limit: size, offset: start };
}

/** The fixed set of tables this module counts. A request never chooses a table name. */
type CountedTable = "admission_sessions" | "admission_applications" | "students";

async function countRows(tx: PoolClient, table: CountedTable): Promise<number> {
  const result = await tx.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${table}`);
  return Number(result.rows[0]?.n ?? 0);
}

interface StatusCountRow {
  status: string;
  count: string;
}

interface SessionRow {
  id: string;
  code: string;
  name: string;
  status: string;
  currency: string;
  academic_year: string;
  application_opens_on: string;
  application_closes_on: string;
  offerings: string;
}

interface ApplicationRow {
  id: string;
  application_number: string;
  status: string;
  session_code: string;
  submitted_at: Date | null;
  created_at: Date;
}

interface StudentRow {
  id: string;
  student_number: string;
  status: string;
  created_at: Date;
}

function toCounts(rows: StatusCountRow[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) counts[row.status] = Number(row.count);
  return counts;
}

function requireTenant(request: TenantRequest): { id: string } {
  const tenant = request.tenant;
  if (tenant === undefined) throw new Error("TenantGuard did not attach a tenant");
  return tenant;
}

@Controller("v1")
@UseGuards(TenantGuard, PrincipalGuard, PermissionGuard)
export class AdmissionsController {
  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {}

  /**
   * Counts by status. Each section appears only when the caller may read that area, so a role
   * without student access cannot learn student counts from this route.
   */
  @Get("admissions/summary")
  @RequirePermissions("admissions.application_read")
  async summary(@Req() request: PrincipalRequest): Promise<{
    sessions?: Record<string, number>;
    applications: Record<string, number>;
    students?: Record<string, number>;
  }> {
    const tenant = requireTenant(request);
    const permissions = request.principal?.permissions ?? new Set<string>();
    return withTenantTransaction(this.pool, tenant.id, async (tx) => {
      const applications = await tx.query<StatusCountRow>(
        "SELECT status, count(*)::text AS count FROM admission_applications GROUP BY status",
      );
      const summary: {
        sessions?: Record<string, number>;
        applications: Record<string, number>;
        students?: Record<string, number>;
      } = { applications: toCounts(applications.rows) };
      if (permissions.has("admissions.session_read")) {
        const sessions = await tx.query<StatusCountRow>(
          "SELECT status, count(*)::text AS count FROM admission_sessions GROUP BY status",
        );
        summary.sessions = toCounts(sessions.rows);
      }
      if (permissions.has("students.read")) {
        const students = await tx.query<StatusCountRow>(
          "SELECT status, count(*)::text AS count FROM students GROUP BY status",
        );
        summary.students = toCounts(students.rows);
      }
      return summary;
    });
  }

  @Get("admissions/sessions")
  @RequirePermissions("admissions.session_read")
  async sessions(
    @Req() request: TenantRequest,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
  ): Promise<Paged<SessionRow>> {
    const tenant = requireTenant(request);
    const page = parsePage(limit, offset);
    return withTenantTransaction(this.pool, tenant.id, async (tx) => {
      const result = await tx.query<SessionRow>(
        `SELECT s.id, s.code, s.name, s.status, s.currency, y.code AS academic_year,
                s.application_opens_on::text, s.application_closes_on::text,
                (SELECT count(*)::text FROM admission_offerings o
                  WHERE o.admission_session_id = s.id) AS offerings
           FROM admission_sessions s
           JOIN academic_years y ON y.id = s.academic_year_id
          ORDER BY s.application_opens_on DESC, s.code
          LIMIT $1 OFFSET $2`,
        [page.limit, page.offset],
      );
      const total = await countRows(tx, "admission_sessions");
      return { items: result.rows, total, limit: page.limit, offset: page.offset };
    });
  }

  @Get("admissions/applications")
  @RequirePermissions("admissions.application_read")
  async applications(
    @Req() request: TenantRequest,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
  ): Promise<Paged<ApplicationRow>> {
    const tenant = requireTenant(request);
    const page = parsePage(limit, offset);
    return withTenantTransaction(this.pool, tenant.id, async (tx) => {
      const result = await tx.query<ApplicationRow>(
        `SELECT a.id, a.application_number, a.status, s.code AS session_code,
                a.submitted_at, a.created_at
           FROM admission_applications a
           JOIN admission_sessions s ON s.id = a.admission_session_id
          ORDER BY a.created_at DESC, a.application_number
          LIMIT $1 OFFSET $2`,
        [page.limit, page.offset],
      );
      const total = await countRows(tx, "admission_applications");
      return { items: result.rows, total, limit: page.limit, offset: page.offset };
    });
  }

  @Get("students")
  @RequirePermissions("students.read")
  async students(
    @Req() request: TenantRequest,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
  ): Promise<Paged<StudentRow>> {
    const tenant = requireTenant(request);
    const page = parsePage(limit, offset);
    return withTenantTransaction(this.pool, tenant.id, async (tx) => {
      const result = await tx.query<StudentRow>(
        `SELECT id, student_number, status, created_at
           FROM students
          ORDER BY student_number
          LIMIT $1 OFFSET $2`,
        [page.limit, page.offset],
      );
      const total = await countRows(tx, "students");
      return { items: result.rows, total, limit: page.limit, offset: page.offset };
    });
  }
}
