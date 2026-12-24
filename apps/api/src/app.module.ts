import { Module } from "@nestjs/common";
import type { AppEnv } from "@erp/config";
import { AdmissionsActionsController } from "./admissions-actions.controller.js";
import { AdmissionsController } from "./admissions.controller.js";
import { AdmissionsApplicationsController } from "./admissions-applications.controller.js";
import { AdmissionsEnquiriesController } from "./admissions-enquiries.controller.js";
import { AdmissionsOfferingsController } from "./admissions-offerings.controller.js";
import { AuthController } from "./auth/auth.controller.js";
import { authSettingsFromEnv, type AuthSettings } from "./auth/auth-settings.js";
import { AuthService } from "./auth/auth.service.js";
import { PermissionGuard, PrincipalGuard, RequestHeaderGuard } from "./auth/auth.guards.js";
import { AUTH_SETTINGS, DATABASE_POOL, WEB_URL, buildPool } from "./database.js";
import { DatabaseLifecycle } from "./database-lifecycle.js";
import { HealthController } from "./health.controller.js";
import { AcademicsController } from "./academics.controller.js";
import { StudentEnrollmentController, StudentsController } from "./students.controller.js";
import { TenantController } from "./tenant.controller.js";
import { TenantGuard } from "./tenant.guard.js";

export interface AppOptions {
  /** Overrides the sign-in settings read from the environment. Used by tests. */
  readonly auth?: AuthSettings | null;
}

/** Builds the application module from validated configuration. */
export function createAppModule(env: AppEnv, options: AppOptions = {}) {
  const authSettings = options.auth !== undefined ? options.auth : authSettingsFromEnv(env);

  @Module({
    controllers: [
      HealthController,
      TenantController,
      AuthController,
      AdmissionsController,
      AdmissionsActionsController,
      AdmissionsEnquiriesController,
      AdmissionsApplicationsController,
      AdmissionsOfferingsController,
      StudentEnrollmentController,
      StudentsController,
      AcademicsController,
    ],
    providers: [
      {
        provide: DATABASE_POOL,
        useFactory: () => buildPool(env.DATABASE_URL, env.DATABASE_POOL_MAX),
      },
      { provide: AUTH_SETTINGS, useValue: authSettings },
      { provide: WEB_URL, useValue: env.WEB_URL },
      AuthService,
      TenantGuard,
      PrincipalGuard,
      PermissionGuard,
      RequestHeaderGuard,
      DatabaseLifecycle,
    ],
  })
  // Nest module classes carry metadata only; the empty body is intentional.
  // eslint-disable-next-line @typescript-eslint/no-extraneous-class
  class AppModule {}
  return AppModule;
}
