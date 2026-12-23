import { Module } from "@nestjs/common";
import type { AppEnv } from "@erp/config";
import { AdmissionsController } from "./admissions.controller.js";
import { DATABASE_POOL, buildPool } from "./database.js";
import { DatabaseLifecycle } from "./database-lifecycle.js";
import { HealthController } from "./health.controller.js";
import { TenantController } from "./tenant.controller.js";
import { TenantGuard } from "./tenant.guard.js";

/** Builds the application module from validated configuration. */
export function createAppModule(env: AppEnv) {
  @Module({
    controllers: [HealthController, TenantController, AdmissionsController],
    providers: [
      {
        provide: DATABASE_POOL,
        useFactory: () => buildPool(env.DATABASE_URL, env.DATABASE_POOL_MAX),
      },
      TenantGuard,
      DatabaseLifecycle,
    ],
  })
  // Nest module classes carry metadata only; the empty body is intentional.
  // eslint-disable-next-line @typescript-eslint/no-extraneous-class
  class AppModule {}
  return AppModule;
}
