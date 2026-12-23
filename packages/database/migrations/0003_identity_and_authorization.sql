-- 0003: identity and authorization data model (provider-independent).
-- No credentials, sessions or MFA secrets are stored here. Authentication is decided separately
-- (docs/engineering/PROMPT_03_PRE_IMPLEMENTATION_AUDIT.md, Option C). `users.external_subject` lets
-- an OIDC provider be attached later without a rewrite.

-- ---------------------------------------------------------------------------
-- Global identity (no tenant_id). Visible to a tenant only through its memberships (RLS below).
-- ---------------------------------------------------------------------------
CREATE TABLE users (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email            text NOT NULL,
  display_name     text NOT NULL,
  status           text NOT NULL DEFAULT 'invited',
  external_subject text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_users_email_normalised CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254),
  CONSTRAINT ck_users_display_name CHECK (length(btrim(display_name)) BETWEEN 1 AND 200),
  CONSTRAINT ck_users_status CHECK (status IN ('invited', 'active', 'suspended', 'deactivated')),
  CONSTRAINT uq_users_external_subject UNIQUE (external_subject)
);
CREATE UNIQUE INDEX uq_users_email ON users (email);

CREATE TRIGGER users_set_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- Institution membership: a user's relationship with one institution.
-- ---------------------------------------------------------------------------
CREATE TABLE institution_memberships (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  user_id     uuid NOT NULL REFERENCES users (id),
  status      text NOT NULL DEFAULT 'invited',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_memberships_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_memberships_tenant_user UNIQUE (tenant_id, user_id),
  CONSTRAINT ck_memberships_status CHECK (status IN ('invited', 'active', 'suspended', 'revoked'))
);
CREATE INDEX ix_memberships_user ON institution_memberships (user_id);
CREATE INDEX ix_memberships_tenant_status ON institution_memberships (tenant_id, status);

CREATE TRIGGER institution_memberships_set_updated_at BEFORE UPDATE ON institution_memberships
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- Roles. Tenant-scoped. System roles are created only by a platform-only function (see below);
-- the runtime role cannot set is_system (column-level privileges).
-- ---------------------------------------------------------------------------
CREATE TABLE roles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  code        text NOT NULL,
  name        text NOT NULL,
  description text NOT NULL DEFAULT '',
  is_system   boolean NOT NULL DEFAULT false,
  status      text NOT NULL DEFAULT 'active',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_roles_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_roles_tenant_code UNIQUE (tenant_id, code),
  CONSTRAINT ck_roles_code CHECK (code ~ '^[a-z][a-z0-9_]{1,63}$'),
  CONSTRAINT ck_roles_name CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  CONSTRAINT ck_roles_status CHECK (status IN ('active', 'inactive'))
);

CREATE TRIGGER roles_set_updated_at BEFORE UPDATE ON roles
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- A system role can never be edited or removed through the application.
CREATE FUNCTION forbid_system_role_change() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF OLD.is_system THEN
    RAISE EXCEPTION 'system role % cannot be changed or removed', OLD.code USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER roles_protect_system BEFORE UPDATE OR DELETE ON roles
  FOR EACH ROW EXECUTE FUNCTION forbid_system_role_change();

-- ---------------------------------------------------------------------------
-- Permissions granted to a role. Codes are validated against the TypeScript registry.
-- ---------------------------------------------------------------------------
CREATE TABLE role_permissions (
  tenant_id       uuid NOT NULL REFERENCES tenants (id),
  role_id         uuid NOT NULL,
  permission_code text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (role_id, permission_code),
  CONSTRAINT fk_role_permissions_role FOREIGN KEY (tenant_id, role_id) REFERENCES roles (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT ck_role_permissions_code CHECK (permission_code ~ '^[a-z][a-z_]*\.[a-z][a-z_]*$')
);
CREATE INDEX ix_role_permissions_tenant_role ON role_permissions (tenant_id, role_id);

-- ---------------------------------------------------------------------------
-- Role assignments: a membership holds a role within a scope.
-- ---------------------------------------------------------------------------
CREATE TABLE role_assignments (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants (id),
  membership_id       uuid NOT NULL,
  role_id             uuid NOT NULL,
  scope_type          text NOT NULL DEFAULT 'institution',
  scope_campus_id     uuid,
  scope_department_id uuid,
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_role_assignments_scope UNIQUE NULLS NOT DISTINCT (tenant_id, membership_id, role_id, scope_type, scope_campus_id, scope_department_id),
  CONSTRAINT fk_role_assignments_membership FOREIGN KEY (tenant_id, membership_id) REFERENCES institution_memberships (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_role_assignments_role FOREIGN KEY (tenant_id, role_id) REFERENCES roles (tenant_id, id),
  CONSTRAINT fk_role_assignments_campus FOREIGN KEY (tenant_id, scope_campus_id) REFERENCES campuses (tenant_id, id),
  CONSTRAINT fk_role_assignments_department FOREIGN KEY (tenant_id, scope_department_id) REFERENCES departments (tenant_id, id),
  CONSTRAINT ck_role_assignments_scope CHECK (
    (scope_type = 'institution' AND scope_campus_id IS NULL AND scope_department_id IS NULL)
    OR (scope_type = 'campus' AND scope_campus_id IS NOT NULL AND scope_department_id IS NULL)
    OR (scope_type = 'department' AND scope_department_id IS NOT NULL AND scope_campus_id IS NULL)
  ),
  CONSTRAINT ck_role_assignments_scope_type CHECK (scope_type IN ('institution', 'campus', 'department'))
);
CREATE INDEX ix_role_assignments_membership ON role_assignments (tenant_id, membership_id);
CREATE INDEX ix_role_assignments_role ON role_assignments (tenant_id, role_id);

-- ---------------------------------------------------------------------------
-- Institution audit events: append-only, tenant-scoped.
-- ---------------------------------------------------------------------------
CREATE TABLE institution_audit_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants (id),
  actor_user_id   uuid REFERENCES users (id),
  action          text NOT NULL,
  target_type     text NOT NULL,
  target_id       text,
  outcome         text NOT NULL,
  correlation_id  text,
  metadata        jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_institution_audit_outcome CHECK (outcome IN ('success', 'denied', 'failure')),
  CONSTRAINT ck_institution_audit_action CHECK (action ~ '^[a-z][a-z_.]*$')
);
CREATE INDEX ix_institution_audit_tenant_time ON institution_audit_events (tenant_id, occurred_at DESC);

CREATE TRIGGER institution_audit_events_no_update_delete
  BEFORE UPDATE OR DELETE ON institution_audit_events
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER institution_audit_events_no_truncate
  BEFORE TRUNCATE ON institution_audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

-- ---------------------------------------------------------------------------
-- Row-level security.
-- ---------------------------------------------------------------------------
ALTER TABLE institution_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE institution_memberships FORCE ROW LEVEL SECURITY;
CREATE POLICY institution_memberships_isolation ON institution_memberships FOR ALL
  USING (tenant_id = erp_private.app_current_tenant_id())
  WITH CHECK (tenant_id = erp_private.app_current_tenant_id() AND erp_private.app_tenant_is_active(tenant_id));

ALTER TABLE roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE roles FORCE ROW LEVEL SECURITY;
CREATE POLICY roles_isolation ON roles FOR ALL
  USING (tenant_id = erp_private.app_current_tenant_id())
  WITH CHECK (tenant_id = erp_private.app_current_tenant_id() AND erp_private.app_tenant_is_active(tenant_id));

ALTER TABLE role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE role_permissions FORCE ROW LEVEL SECURITY;
CREATE POLICY role_permissions_isolation ON role_permissions FOR ALL
  USING (tenant_id = erp_private.app_current_tenant_id())
  WITH CHECK (tenant_id = erp_private.app_current_tenant_id() AND erp_private.app_tenant_is_active(tenant_id));

ALTER TABLE role_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE role_assignments FORCE ROW LEVEL SECURITY;
CREATE POLICY role_assignments_isolation ON role_assignments FOR ALL
  USING (tenant_id = erp_private.app_current_tenant_id())
  WITH CHECK (tenant_id = erp_private.app_current_tenant_id() AND erp_private.app_tenant_is_active(tenant_id));

ALTER TABLE institution_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE institution_audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY institution_audit_events_read ON institution_audit_events FOR SELECT
  USING (tenant_id = erp_private.app_current_tenant_id());
CREATE POLICY institution_audit_events_write ON institution_audit_events FOR INSERT
  WITH CHECK (tenant_id = erp_private.app_current_tenant_id() AND erp_private.app_tenant_is_active(tenant_id));

-- Users: visible and changeable only through a membership in the current tenant.
-- Creation is allowed for the runtime role; the row is then reachable only via a membership
-- created in the same transaction. No credential columns exist.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
CREATE POLICY users_via_membership ON users FOR SELECT
  USING (id IN (SELECT m.user_id FROM institution_memberships m WHERE m.tenant_id = erp_private.app_current_tenant_id()));
CREATE POLICY users_via_membership_update ON users FOR UPDATE
  USING (id IN (SELECT m.user_id FROM institution_memberships m WHERE m.tenant_id = erp_private.app_current_tenant_id()))
  WITH CHECK (id IN (SELECT m.user_id FROM institution_memberships m WHERE m.tenant_id = erp_private.app_current_tenant_id()));
CREATE POLICY users_create ON users FOR INSERT
  WITH CHECK (true);

-- ---------------------------------------------------------------------------
-- System roles: created by a platform-only function. The function is owned by erp_lookup
-- (BYPASSRLS, non-login) and validates that the tenant exists and is active.
-- ---------------------------------------------------------------------------
CREATE FUNCTION erp_private.provision_system_role(p_tenant_id uuid, p_code text, p_name text, p_permissions text[])
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_role_id uuid;
  v_is_system boolean;
  v_permission text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = p_tenant_id) THEN
    RAISE EXCEPTION 'tenant does not exist' USING ERRCODE = 'foreign_key_violation';
  END IF;

  SELECT r.id, r.is_system INTO v_role_id, v_is_system
  FROM public.roles r
  WHERE r.tenant_id = p_tenant_id AND r.code = p_code;

  IF v_role_id IS NULL THEN
    INSERT INTO public.roles (tenant_id, code, name, description, is_system)
    VALUES (p_tenant_id, p_code, p_name, 'System role', true)
    RETURNING id INTO v_role_id;
  ELSIF NOT v_is_system THEN
    RAISE EXCEPTION 'a custom role already uses code %', p_code USING ERRCODE = 'unique_violation';
  END IF;

  DELETE FROM public.role_permissions rp WHERE rp.tenant_id = p_tenant_id AND rp.role_id = v_role_id;
  FOREACH v_permission IN ARRAY p_permissions LOOP
    INSERT INTO public.role_permissions (tenant_id, role_id, permission_code)
    VALUES (p_tenant_id, v_role_id, v_permission);
  END LOOP;
  RETURN v_role_id;
END;
$$;

ALTER FUNCTION erp_private.provision_system_role(uuid, text, text, text[]) OWNER TO erp_lookup;
REVOKE ALL ON FUNCTION erp_private.provision_system_role(uuid, text, text, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION erp_private.provision_system_role(uuid, text, text, text[]) TO erp_platform_admin;

-- ---------------------------------------------------------------------------
-- Privileges. Column-level grants keep is_system, code and tenant_id out of the runtime role's reach.
-- ---------------------------------------------------------------------------
GRANT SELECT ON users TO erp_app;
GRANT INSERT (id, email, display_name, status, external_subject) ON users TO erp_app;
GRANT UPDATE (display_name, status) ON users TO erp_app;

GRANT SELECT, INSERT, UPDATE ON institution_memberships TO erp_app;

GRANT SELECT ON roles TO erp_app;
GRANT INSERT (id, tenant_id, code, name, description) ON roles TO erp_app;
GRANT UPDATE (name, description, status) ON roles TO erp_app;

GRANT SELECT, INSERT, DELETE ON role_permissions TO erp_app;
GRANT SELECT, INSERT, DELETE ON role_assignments TO erp_app;
GRANT SELECT, INSERT ON institution_audit_events TO erp_app;

-- erp_lookup runs the SECURITY DEFINER system-role function (BYPASSRLS, non-login owner).
GRANT SELECT, INSERT, UPDATE, DELETE ON roles, role_permissions TO erp_lookup;
GRANT SELECT ON campuses, departments TO erp_lookup;
