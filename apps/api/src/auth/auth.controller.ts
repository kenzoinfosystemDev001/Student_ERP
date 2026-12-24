import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Logger,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { MAX_PASSWORD_LENGTH } from "@erp/database";
import type { Request, Response } from "express";
import { TenantGuard, type TenantRequest } from "../tenant.guard.js";
import { SESSION_COOKIE, SESSION_LIFETIME_SECONDS } from "./auth-settings.js";
import { AuthService, SignInFailedError, SignInUnavailableError } from "./auth.service.js";
import {
  PrincipalGuard,
  PermissionGuard,
  RequestHeaderGuard,
  readCookie,
  type PrincipalRequest,
} from "./auth.guards.js";

const SIGN_IN_MESSAGE = "the email or password is not right";

/** A short, secret-free description of an error for the log. */
function describe(error: unknown): string {
  if (error instanceof Error) return error.name;
  return "unknown error";
}

/**
 * Sign-in routes. Every route resolves the institution from the Host header first, so a session
 * from one institution is never accepted by another.
 */
@Controller("v1/auth")
@UseGuards(TenantGuard)
export class AuthController {
  private readonly logger = new Logger("auth");

  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Get("login")
  async login(@Req() request: TenantRequest, @Res() response: Response): Promise<void> {
    try {
      const target = await this.auth.startLogin(request.tenant?.id ?? "");
      response.redirect(302, target);
    } catch (error) {
      if (error instanceof SignInUnavailableError) {
        throw new ServiceUnavailableException("sign-in is not configured");
      }
      this.logger.error(`sign-in could not start: ${describe(error)}`);
      throw error;
    }
  }

  @Get("callback")
  async callback(@Req() request: TenantRequest, @Res() response: Response): Promise<void> {
    const loginPage = `${this.auth.webUrl}/login`;
    try {
      const token = await this.auth.finishLogin(request.tenant?.id ?? "", request.originalUrl);
      const secure = this.auth.secureCookies ? "; Secure" : "";
      response.setHeader(
        "Set-Cookie",
        `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${String(SESSION_LIFETIME_SECONDS)}${secure}`,
      );
      response.redirect(302, `${this.auth.webUrl}/dashboard`);
    } catch (error) {
      if (error instanceof SignInFailedError) {
        this.logger.warn(`sign-in refused: ${error.reason}`);
        response.redirect(302, `${loginPage}?error=sign_in_failed`);
        return;
      }
      if (error instanceof SignInUnavailableError) {
        response.redirect(302, `${loginPage}?error=sign_in_unavailable`);
        return;
      }
      this.logger.error(`sign-in callback failed: ${describe(error)}`);
      throw error;
    }
  }

  /**
   * Username and password sign-in. Returns the session token for the web server to store in the
   * browser cookie; the browser never calls this route directly.
   */
  @Post("password-login")
  @HttpCode(200)
  @UseGuards(RequestHeaderGuard)
  async passwordLogin(
    @Req() request: TenantRequest,
    @Body() body: Record<string, unknown>,
  ): Promise<{ token: string; maxAgeSeconds: number }> {
    const email = typeof body["email"] === "string" ? body["email"].trim().toLowerCase() : "";
    const password = typeof body["password"] === "string" ? body["password"] : "";
    if (
      email.length === 0 ||
      email.length > 254 ||
      password.length === 0 ||
      password.length > MAX_PASSWORD_LENGTH
    ) {
      throw new UnauthorizedException(SIGN_IN_MESSAGE);
    }
    try {
      const token = await this.auth.signInWithPassword(request.tenant?.id ?? "", email, password);
      return { token, maxAgeSeconds: SESSION_LIFETIME_SECONDS };
    } catch (error) {
      if (error instanceof SignInFailedError) {
        this.logger.warn(`password sign-in refused: ${error.reason}`);
        throw new UnauthorizedException(SIGN_IN_MESSAGE);
      }
      throw error;
    }
  }

  @Post("logout")
  @HttpCode(204)
  @UseGuards(RequestHeaderGuard)
  async logout(@Req() request: Request, @Res() response: Response): Promise<void> {
    const tenant = (request as TenantRequest).tenant;
    const token = readCookie(request.headers.cookie, SESSION_COOKIE);
    if (tenant !== undefined && token !== null) {
      await this.auth.revokeToken(tenant.id, token);
    }
    const secure = this.auth.secureCookies ? "; Secure" : "";
    response.setHeader(
      "Set-Cookie",
      `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`,
    );
    response.end();
  }

  @Get("me")
  @UseGuards(PrincipalGuard, PermissionGuard)
  me(@Req() request: PrincipalRequest): {
    displayName: string;
    email: string;
    permissions: string[];
  } {
    const principal = request.principal;
    if (principal === undefined) throw new ServiceUnavailableException();
    return {
      displayName: principal.displayName,
      email: principal.email,
      permissions: [...principal.permissions].sort(),
    };
  }
}
