import { describe, expect, it } from "vitest";
import { EnvValidationError, parseEnv } from "./env.js";

const validDev = {
  DATABASE_URL: "postgresql://erp_app:secret@localhost:5432/erp_dev",
};

describe("parseEnv", () => {
  it("applies defaults for a minimal development environment", () => {
    const env = parseEnv(validDev);
    expect(env.NODE_ENV).toBe("development");
    expect(env.API_PORT).toBe(4000);
    expect(env.DATABASE_POOL_MAX).toBe(10);
    expect(env.CORS_ALLOWED_ORIGINS).toEqual(["http://localhost:3000"]);
  });

  it("names the missing variable and does not reveal values", () => {
    try {
      parseEnv({});
      expect.fail("expected EnvValidationError");
    } catch (error) {
      expect(error).toBeInstanceOf(EnvValidationError);
      const message = (error as Error).message;
      expect(message).toContain("DATABASE_URL");
    }
  });

  it("rejects a non-PostgreSQL URL without echoing the value", () => {
    const secretLike = "mysql://user:TOPSECRET@host/db";
    try {
      parseEnv({ DATABASE_URL: secretLike });
      expect.fail("expected EnvValidationError");
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain("DATABASE_URL");
      expect(message).not.toContain("TOPSECRET");
      expect(message).not.toContain(secretLike);
    }
  });

  it("requires TLS in production", () => {
    expect(() => parseEnv({ ...validDev, NODE_ENV: "production" })).toThrow(/sslmode=require/);
  });

  it("accepts TLS in production", () => {
    const env = parseEnv({
      DATABASE_URL: "postgresql://erp_app:secret@db.example.internal:5432/erp?sslmode=require",
      NODE_ENV: "production",
    });
    expect(env.NODE_ENV).toBe("production");
  });

  it("parses a comma-separated CORS allow-list and rejects non-http origins", () => {
    const env = parseEnv({
      ...validDev,
      CORS_ALLOWED_ORIGINS: "https://a.example.edu, https://b.example.edu",
    });
    expect(env.CORS_ALLOWED_ORIGINS).toEqual(["https://a.example.edu", "https://b.example.edu"]);
    expect(() => parseEnv({ ...validDev, CORS_ALLOWED_ORIGINS: "javascript:alert(1)" })).toThrow(
      EnvValidationError,
    );
  });

  it("rejects an out-of-range pool size", () => {
    expect(() => parseEnv({ ...validDev, DATABASE_POOL_MAX: "0" })).toThrow(/DATABASE_POOL_MAX/);
  });
});
