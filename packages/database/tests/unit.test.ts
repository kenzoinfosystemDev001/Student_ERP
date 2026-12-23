import { describe, expect, it } from "vitest";
import {
  assertTenantId,
  assertTransition,
  canTransition,
  InvalidTenantIdError,
  isOperational,
  isTenantStatus,
  TENANT_STATUSES,
  TenantLifecycleError,
} from "../src/index.js";

describe("tenant lifecycle rules", () => {
  it("allows the documented transitions", () => {
    expect(canTransition("provisioning", "active")).toBe(true);
    expect(canTransition("active", "suspended")).toBe(true);
    expect(canTransition("suspended", "active")).toBe(true);
    expect(canTransition("deletion_pending", "archived")).toBe(true);
    expect(canTransition("archived", "active")).toBe(true);
  });

  it("refuses skips and reversals outside the table", () => {
    expect(canTransition("provisioning", "suspended")).toBe(false);
    expect(canTransition("archived", "suspended")).toBe(false);
    expect(canTransition("deletion_pending", "suspended")).toBe(false);
  });

  it("refuses same-state transitions", () => {
    for (const status of TENANT_STATUSES) {
      expect(canTransition(status, status)).toBe(false);
    }
  });

  it("throws a typed error for an illegal transition", () => {
    expect(() => {
      assertTransition("archived", "active");
    }).not.toThrow();
    expect(() => {
      assertTransition("archived", "suspended");
    }).toThrow(TenantLifecycleError);
  });

  it("only an active tenant is operational", () => {
    expect(TENANT_STATUSES.filter((status) => isOperational(status))).toEqual(["active"]);
  });

  it("recognises only known statuses", () => {
    expect(isTenantStatus("active")).toBe(true);
    expect(isTenantStatus("deleted")).toBe(false);
  });
});

describe("tenant id validation", () => {
  it("accepts a UUID and normalises case", () => {
    expect(assertTenantId("7F9C2A1E-4B3D-4C5E-8F6A-1B2C3D4E5F60")).toBe(
      "7f9c2a1e-4b3d-4c5e-8f6a-1b2c3d4e5f60",
    );
  });

  it("rejects anything that is not a UUID", () => {
    for (const value of ["", "1", "' OR '1'='1", "00000000-0000-0000-0000-00000000000g"]) {
      expect(() => assertTenantId(value)).toThrow(InvalidTenantIdError);
    }
  });
});
