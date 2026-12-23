import { Controller, Get, Inject, Req, UseGuards } from "@nestjs/common";
import { withTenantTransaction } from "@erp/database";
import type { Pool } from "pg";
import { DATABASE_POOL } from "./database.js";
import { TenantGuard, type TenantRequest } from "./tenant.guard.js";

interface CampusRow {
  code: string;
  name: string;
  status: string;
}

@Controller("v1")
@UseGuards(TenantGuard)
export class TenantController {
  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {}

  /** Public profile of the tenant that owns this host. */
  @Get("tenant")
  profile(@Req() request: TenantRequest): { slug: string; legalName: string; status: string } {
    const tenant = request.tenant;
    if (tenant === undefined) throw new Error("TenantGuard did not attach a tenant");
    return { slug: tenant.slug, legalName: tenant.legalName, status: tenant.status };
  }

  /** Campuses of the tenant that owns this host. Row-level security limits the rows. */
  @Get("campuses")
  async campuses(@Req() request: TenantRequest): Promise<{ campuses: CampusRow[] }> {
    const tenant = request.tenant;
    if (tenant === undefined) throw new Error("TenantGuard did not attach a tenant");
    const rows = await withTenantTransaction(this.pool, tenant.id, async (tx) => {
      const result = await tx.query<CampusRow>(
        "SELECT code, name, status FROM campuses ORDER BY code",
      );
      return result.rows;
    });
    return { campuses: rows };
  }
}
