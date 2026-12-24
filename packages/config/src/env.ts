import { z } from "zod";

/**
 * Runtime environment validation. Startup fails when configuration is missing or invalid.
 *
 * Error messages name the variable that failed and the rule it broke. They never include
 * the submitted value, because values may be credentials (docs/engineering/05 §13, 06 §11).
 */

const postgresUrl = z
  .string()
  .min(1)
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === "postgresql:" || url.protocol === "postgres:";
    } catch {
      return false;
    }
  }, "must be a postgresql:// connection string");

const httpUrl = z
  .string()
  .min(1)
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === "http:" || url.protocol === "https:";
    } catch {
      return false;
    }
  }, "must be an http:// or https:// URL");

const baseSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "staging", "production"]).default("development"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  DATABASE_URL: postgresUrl,
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  WEB_URL: httpUrl.default("http://localhost:3000"),
  /** Public base URL of this API. The login callback is <API_PUBLIC_URL>/v1/auth/callback. */
  API_PUBLIC_URL: httpUrl.default("http://localhost:4000"),
  /** Managed OpenID Connect provider (Auth0). Sign-in stays disabled until all three are set. */
  AUTH0_DOMAIN: z
    .string()
    .regex(
      /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i,
      "must be a hostname",
    )
    .optional(),
  AUTH0_CLIENT_ID: z.string().min(1).optional(),
  AUTH0_CLIENT_SECRET: z.string().min(1).optional(),
  CORS_ALLOWED_ORIGINS: z
    .string()
    .default("http://localhost:3000")
    .transform((value) =>
      value
        .split(",")
        .map((item) => item.trim())
        .filter((item) => item.length > 0),
    )
    .pipe(z.array(httpUrl)),
});

export type AppEnv = z.infer<typeof baseSchema>;

export class EnvValidationError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Invalid environment configuration: ${issues.join("; ")}`);
    this.name = "EnvValidationError";
    this.issues = issues;
  }
}

/**
 * Parse and validate environment variables.
 * Production-only rules are applied on top of the base schema.
 */
export function parseEnv(source: Record<string, string | undefined> = process.env): AppEnv {
  const result = baseSchema.safeParse(source);
  const issues: string[] = [];

  if (!result.success) {
    for (const issue of result.error.issues) {
      const name = issue.path.join(".") || "(root)";
      issues.push(`${name} ${issue.message}`);
    }
    throw new EnvValidationError(issues);
  }

  const env = result.data;

  // Production database connections must use TLS. Checked on the URL's query string only.
  if (env.NODE_ENV === "production" || env.NODE_ENV === "staging") {
    const url = new URL(env.DATABASE_URL);
    const sslmode = url.searchParams.get("sslmode");
    if (sslmode !== "require" && sslmode !== "verify-full") {
      issues.push(
        "DATABASE_URL must set sslmode=require or sslmode=verify-full outside development",
      );
    }
  }

  if (issues.length > 0) {
    throw new EnvValidationError(issues);
  }

  return env;
}
