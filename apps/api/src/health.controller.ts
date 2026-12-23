import { Controller, Get, Inject, ServiceUnavailableException } from "@nestjs/common";
import type { Pool } from "pg";
import { DATABASE_POOL } from "./database.js";

@Controller()
export class HealthController {
  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {}

  /** Liveness: the process is up. Does not touch the database. */
  @Get("health")
  health(): { status: "ok" } {
    return { status: "ok" };
  }

  /** Readiness: the database answers. Returns 503 otherwise. */
  @Get("ready")
  async ready(): Promise<{ status: "ready"; database: "up" }> {
    try {
      await this.pool.query("SELECT 1");
      return { status: "ready", database: "up" };
    } catch {
      throw new ServiceUnavailableException({ status: "not_ready", database: "down" });
    }
  }
}
