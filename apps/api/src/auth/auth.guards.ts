import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  SetMetadata,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import type { TenantRequest } from "../tenant.guard.js";
import { SESSION_COOKIE } from "./auth-settings.js";
import { AuthService, type Principal } from "./auth.service.js";

export interface PrincipalRequest extends TenantRequest {
  principal?: Principal;
}

const PERMISSIONS_KEY = "erp:required-permissions";

/** Declares the permissions a route needs. All listed permissions are required. */
export const RequirePermissions = (...permissions: string[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);

/** Reads one cookie from a Cookie header. Returns null when it is absent or malformed. */
export function readCookie(header: string | undefined, name: string): string | null {
  if (header === undefined) return null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() !== name) continue;
    const value = part.slice(index + 1).trim();
    return /^[A-Za-z0-9_-]{20,128}$/.test(value) ? value : null;
  }
  return null;
}

/** Authenticates the request from the session cookie. Must run after TenantGuard. */
@Injectable()
export class PrincipalGuard implements CanActivate {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<PrincipalRequest>();
    if (request.tenant === undefined) {
      throw new NotFoundException();
    }
    const token = readCookie(request.headers.cookie, SESSION_COOKIE);
    if (token === null) {
      throw new UnauthorizedException();
    }
    const principal = await this.auth.principalForToken(request.tenant.id, token);
    if (principal === null) {
      throw new UnauthorizedException();
    }
    request.principal = principal;
    return true;
  }
}

/** Checks the permissions declared with @RequirePermissions. Must run after PrincipalGuard. */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required =
      this.reflector.getAllAndOverride<string[] | undefined>(PERMISSIONS_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];
    const request = context.switchToHttp().getRequest<PrincipalRequest>();
    const granted = request.principal?.permissions;
    if (granted === undefined) {
      throw new UnauthorizedException();
    }
    if (!required.every((permission) => granted.has(permission))) {
      throw new ForbiddenException();
    }
    return true;
  }
}

/**
 * Rejects state-changing requests that lack the X-ERP-Request header. A browser form on another
 * site cannot add a custom header without a CORS preflight, which this API does not allow.
 */
@Injectable()
export class RequestHeaderGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const method = request.method.toUpperCase();
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") return true;
    if (request.headers["x-erp-request"] !== "1") {
      throw new ForbiddenException();
    }
    return true;
  }
}
