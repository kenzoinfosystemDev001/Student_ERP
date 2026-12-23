import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Request } from "express";
import type { Pool } from "pg";
import { DATABASE_POOL } from "./database.js";
import { resolveTenantByHost, type ResolvedTenant } from "./tenant-host.js";

export interface TenantRequest extends Request {
  tenant?: ResolvedTenant;
}

/**
 * Attaches the tenant resolved from the Host header. Unknown or unverified hosts get a plain 404
 * that does not reveal whether a tenant exists (ISO-01 concealment).
 */
@Injectable()
export class TenantGuard implements CanActivate {
  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<TenantRequest>();
    const tenant = await resolveTenantByHost(this.pool, request.hostname);
    if (tenant === null) {
      throw new NotFoundException();
    }
    request.tenant = tenant;
    return true;
  }
}
