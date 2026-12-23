/**
 * Tenant lifecycle rules (docs/engineering/04 §3).
 *
 * The database trigger `tenants_status_transition` enforces the same table. A parity test
 * checks that both agree for every pair of statuses, so the two cannot drift.
 */

export const TENANT_STATUSES = [
  "provisioning",
  "active",
  "suspended",
  "inactive",
  "deletion_pending",
  "archived",
] as const;

export type TenantStatus = (typeof TENANT_STATUSES)[number];

const TRANSITIONS: Readonly<Record<TenantStatus, readonly TenantStatus[]>> = {
  provisioning: ["active", "inactive"],
  active: ["suspended", "inactive", "deletion_pending"],
  suspended: ["active", "inactive", "deletion_pending"],
  inactive: ["active", "deletion_pending"],
  deletion_pending: ["archived", "active"],
  archived: ["active"],
};

export function isTenantStatus(value: string): value is TenantStatus {
  return (TENANT_STATUSES as readonly string[]).includes(value);
}

export function canTransition(from: TenantStatus, to: TenantStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: TenantStatus, to: TenantStatus): void {
  if (!canTransition(from, to)) {
    throw new TenantLifecycleError(from, to);
  }
}

/** Only an active tenant may perform normal institutional operations. */
export function isOperational(status: TenantStatus): boolean {
  return status === "active";
}

export class TenantLifecycleError extends Error {
  readonly from: TenantStatus;
  readonly to: TenantStatus;

  constructor(from: TenantStatus, to: TenantStatus) {
    super(`invalid tenant status transition from ${from} to ${to}`);
    this.name = "TenantLifecycleError";
    this.from = from;
    this.to = to;
  }
}
