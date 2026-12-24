/**
 * The permission registry. The single source of truth for permission codes and the system roles
 * that hold them. The seed provisions these roles; the API checks codes against this list.
 *
 * Codes use the database format `area.action`, with exactly one dot and lowercase words joined by
 * underscores (migration 0003 enforces the format).
 */

export const PERMISSIONS = [
  "admissions.session_read",
  "admissions.session_manage",
  "admissions.enquiry_read",
  "admissions.enquiry_manage",
  "admissions.application_read",
  "admissions.application_manage",
  "admissions.application_review",
  "students.read",
  "students.enroll",
  "students.manage",
  "academic.read",
  "academic.structure_manage",
  "academic.curriculum_approve",
  "academic.registration_manage",
  "institution.membership_read",
  "institution.audit_read",
] as const;

export type PermissionCode = (typeof PERMISSIONS)[number];

export function isPermissionCode(value: string): value is PermissionCode {
  return (PERMISSIONS as readonly string[]).includes(value);
}

export interface SystemRoleDefinition {
  code: string;
  name: string;
  permissions: readonly PermissionCode[];
}

/** Roles every institution starts with. Institutions can add custom roles later. */
export const SYSTEM_ROLES: readonly SystemRoleDefinition[] = [
  {
    code: "institution_admin",
    name: "Institution administrator",
    permissions: PERMISSIONS,
  },
  {
    code: "admission_manager",
    name: "Admission manager",
    permissions: [
      "admissions.session_read",
      "admissions.session_manage",
      "admissions.enquiry_read",
      "admissions.enquiry_manage",
      "admissions.application_read",
      "admissions.application_manage",
      "admissions.application_review",
      "students.read",
    ],
  },
  {
    code: "registrar",
    name: "Registrar",
    permissions: [
      "admissions.session_read",
      "admissions.application_read",
      "admissions.application_manage",
      "admissions.application_review",
      "students.read",
      "students.enroll",
      "students.manage",
      "academic.read",
      "academic.structure_manage",
      "academic.curriculum_approve",
      "academic.registration_manage",
      "institution.membership_read",
    ],
  },
  {
    code: "admission_officer",
    name: "Admission officer",
    permissions: [
      "admissions.session_read",
      "admissions.enquiry_read",
      "admissions.enquiry_manage",
      "admissions.application_read",
      "admissions.application_manage",
    ],
  },
  {
    code: "staff_viewer",
    name: "Staff viewer",
    permissions: [
      "admissions.session_read",
      "admissions.enquiry_read",
      "admissions.application_read",
      "students.read",
      "academic.read",
    ],
  },
];
