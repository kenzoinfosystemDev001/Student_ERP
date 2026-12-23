-- 0002 — Row-level security, privileged tenancy functions, grants, and lifecycle guards.
-- Requires roles created by infrastructure/database/bootstrap-roles.sql:
--   erp_migrator        LOGIN, owns tables; member of erp_lookup
--   erp_lookup          NOLOGIN, BYPASSRLS; owns the SECURITY DEFINER functions below
--   erp_app             LOGIN, runtime role; no BYPASSRLS, not owner
--   erp_platform_admin  LOGIN, platform operations only; no direct tenant-table access
--
-- Design (docs/engineering/04 §9, 09 ADR-011, ADR-012):
--   * Tenant context is a transaction-local setting app.tenant_id set by the application.
--   * Missing or blank context matches no rows (fail closed).
--   * Writes also require the tenant to be active (suspended tenants cannot write).
--   * The only bypass is erp_lookup, used solely inside the narrow functions in this file.

-- ---------------------------------------------------------------------------
-- Tenant context helpers.
-- ---------------------------------------------------------------------------
CREATE FUNCTION erp_private.app_current_tenant_id() RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid;
$$;

-- Owned by erp_lookup so it can read tenants despite RLS on that table.
CREATE FUNCTION erp_private.app_tenant_is_active(p_tenant_id uuid) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.tenants t WHERE t.id = p_tenant_id AND t.status = 'active'
  );
$$;

-- ---------------------------------------------------------------------------
-- Tenant status transitions (docs/engineering/04 §3). Enforced in the database.
-- ---------------------------------------------------------------------------
CREATE FUNCTION enforce_tenant_status_transition() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  IF NOT (
    (OLD.status = 'provisioning'     AND NEW.status IN ('active', 'inactive'))
    OR (OLD.status = 'active'        AND NEW.status IN ('suspended', 'inactive', 'deletion_pending'))
    OR (OLD.status = 'suspended'     AND NEW.status IN ('active', 'inactive', 'deletion_pending'))
    OR (OLD.status = 'inactive'      AND NEW.status IN ('active', 'deletion_pending'))
    OR (OLD.status = 'deletion_pending' AND NEW.status IN ('archived', 'active'))
    OR (OLD.status = 'archived'      AND NEW.status = 'active')
  ) THEN
    RAISE EXCEPTION 'invalid tenant status transition from % to %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.status_changed_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER tenants_status_transition BEFORE UPDATE OF status ON tenants
  FOR EACH ROW EXECUTE FUNCTION enforce_tenant_status_transition();

-- ---------------------------------------------------------------------------
-- Append-only platform audit log.
-- ---------------------------------------------------------------------------
CREATE FUNCTION forbid_mutation() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'table % is append-only', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER platform_audit_logs_no_update_delete
  BEFORE UPDATE OR DELETE ON platform_audit_logs
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER platform_audit_logs_no_truncate
  BEFORE TRUNCATE ON platform_audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

-- ---------------------------------------------------------------------------
-- Privileged functions (SECURITY DEFINER, owned by erp_lookup, fixed search_path).
-- ---------------------------------------------------------------------------

-- Pre-login host resolution: returns only public branding and status, verified domains only.
CREATE FUNCTION erp_private.resolve_tenant_by_hostname(p_hostname text)
RETURNS TABLE (tenant_id uuid, slug text, legal_name text, status text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT t.id, t.slug, t.legal_name, t.status
  FROM public.tenant_domains d
  JOIN public.tenants t ON t.id = d.tenant_id
  WHERE d.hostname = lower(p_hostname)
    AND d.verification_status = 'verified';
$$;

-- Pre-login slug resolution for the platform's own subdomains.
CREATE FUNCTION erp_private.resolve_tenant_by_slug(p_slug text)
RETURNS TABLE (tenant_id uuid, slug text, legal_name text, status text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT t.id, t.slug, t.legal_name, t.status
  FROM public.tenants t
  WHERE t.slug = lower(p_slug);
$$;

-- Platform operation: create a tenant in 'provisioning' and audit it.
CREATE FUNCTION erp_private.provision_tenant(
  p_slug text,
  p_legal_name text,
  p_timezone text,
  p_locale text,
  p_currency_code text,
  p_actor_id text,
  p_reason text,
  p_correlation_id text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.tenants (slug, legal_name, status, timezone, locale, currency_code)
  VALUES (lower(p_slug), p_legal_name, 'provisioning', p_timezone, p_locale, p_currency_code::char(3))
  RETURNING id INTO v_id;

  INSERT INTO public.platform_audit_logs (actor_id, action, target_tenant_id, reason, correlation_id)
  VALUES (p_actor_id, 'tenant.provisioned', v_id, p_reason, p_correlation_id);

  RETURN v_id;
END;
$$;

-- Platform operation: change tenant lifecycle status (transition enforced by trigger) and audit it.
CREATE FUNCTION erp_private.set_tenant_status(
  p_tenant_id uuid,
  p_status text,
  p_actor_id text,
  p_reason text,
  p_correlation_id text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_previous text;
BEGIN
  SELECT t.status INTO v_previous FROM public.tenants t WHERE t.id = p_tenant_id FOR UPDATE;
  IF v_previous IS NULL THEN
    RAISE EXCEPTION 'tenant not found' USING ERRCODE = 'no_data_found';
  END IF;
  -- A same-state request is not a lifecycle transition; reject it so no misleading audit row is written.
  IF v_previous = p_status THEN
    RAISE EXCEPTION 'tenant is already in status %', p_status USING ERRCODE = 'check_violation';
  END IF;

  UPDATE public.tenants SET status = p_status WHERE id = p_tenant_id;

  INSERT INTO public.platform_audit_logs (actor_id, action, target_tenant_id, reason, correlation_id, metadata)
  VALUES (
    p_actor_id,
    'tenant.status_changed',
    p_tenant_id,
    p_reason,
    p_correlation_id,
    jsonb_build_object('from', v_previous, 'to', p_status)
  );
END;
$$;

-- Ownership: definer functions run as the non-login, BYPASSRLS role.
ALTER FUNCTION erp_private.app_tenant_is_active(uuid) OWNER TO erp_lookup;
ALTER FUNCTION erp_private.resolve_tenant_by_hostname(text) OWNER TO erp_lookup;
ALTER FUNCTION erp_private.resolve_tenant_by_slug(text) OWNER TO erp_lookup;
ALTER FUNCTION erp_private.provision_tenant(text, text, text, text, text, text, text, text) OWNER TO erp_lookup;
ALTER FUNCTION erp_private.set_tenant_status(uuid, text, text, text, text) OWNER TO erp_lookup;

-- ---------------------------------------------------------------------------
-- Privileges on functions: nothing for PUBLIC; grant per role.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION erp_private.app_current_tenant_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION erp_private.app_tenant_is_active(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION erp_private.resolve_tenant_by_hostname(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION erp_private.resolve_tenant_by_slug(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION erp_private.provision_tenant(text, text, text, text, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION erp_private.set_tenant_status(uuid, text, text, text, text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION erp_private.app_current_tenant_id() TO erp_app, erp_platform_admin, erp_migrator;
GRANT EXECUTE ON FUNCTION erp_private.app_tenant_is_active(uuid) TO erp_app, erp_platform_admin, erp_migrator;
GRANT EXECUTE ON FUNCTION erp_private.resolve_tenant_by_hostname(text) TO erp_app;
GRANT EXECUTE ON FUNCTION erp_private.resolve_tenant_by_slug(text) TO erp_app;
GRANT EXECUTE ON FUNCTION erp_private.provision_tenant(text, text, text, text, text, text, text, text) TO erp_platform_admin;
GRANT EXECUTE ON FUNCTION erp_private.set_tenant_status(uuid, text, text, text, text) TO erp_platform_admin;

-- ---------------------------------------------------------------------------
-- Table privileges. RLS limits rows; these limit operations.
-- ---------------------------------------------------------------------------
-- erp_lookup: only what the definer functions need.
GRANT SELECT, INSERT, UPDATE ON tenants TO erp_lookup;
GRANT SELECT ON tenant_domains, tenant_subscriptions TO erp_lookup;
GRANT INSERT ON platform_audit_logs TO erp_lookup;

-- Runtime role: tenants are read-only to the application; status changes are platform-only.
REVOKE ALL ON tenants FROM erp_app;
GRANT SELECT ON tenants TO erp_app;
REVOKE ALL ON platform_audit_logs FROM erp_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  tenant_domains, tenant_features, tenant_settings, tenant_subscriptions,
  campuses, departments, academic_years
TO erp_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON idempotency_keys TO erp_app;
GRANT SELECT, INSERT, UPDATE ON outbox_events TO erp_app;
GRANT SELECT, INSERT ON processed_events TO erp_app;

-- Platform role: read the audit trail; no direct tenant-table access.
REVOKE ALL ON platform_audit_logs FROM erp_platform_admin;
GRANT SELECT ON platform_audit_logs TO erp_platform_admin;

-- ---------------------------------------------------------------------------
-- Row-level security.
-- ---------------------------------------------------------------------------

-- Tenants: a tenant session can see only its own row. No direct writes for runtime roles.
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenants_self_read ON tenants
  FOR SELECT
  USING (id = erp_private.app_current_tenant_id());

-- Tenant-owned tables: identical policy shape.
ALTER TABLE tenant_domains ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_domains FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_domains_isolation ON tenant_domains FOR ALL
  USING (tenant_id = erp_private.app_current_tenant_id())
  WITH CHECK (tenant_id = erp_private.app_current_tenant_id() AND erp_private.app_tenant_is_active(tenant_id));

ALTER TABLE tenant_features ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_features FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_features_isolation ON tenant_features FOR ALL
  USING (tenant_id = erp_private.app_current_tenant_id())
  WITH CHECK (tenant_id = erp_private.app_current_tenant_id() AND erp_private.app_tenant_is_active(tenant_id));

ALTER TABLE tenant_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_settings_isolation ON tenant_settings FOR ALL
  USING (tenant_id = erp_private.app_current_tenant_id())
  WITH CHECK (tenant_id = erp_private.app_current_tenant_id() AND erp_private.app_tenant_is_active(tenant_id));

ALTER TABLE tenant_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_subscriptions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_subscriptions_isolation ON tenant_subscriptions FOR ALL
  USING (tenant_id = erp_private.app_current_tenant_id())
  WITH CHECK (tenant_id = erp_private.app_current_tenant_id() AND erp_private.app_tenant_is_active(tenant_id));

ALTER TABLE campuses ENABLE ROW LEVEL SECURITY;
ALTER TABLE campuses FORCE ROW LEVEL SECURITY;
CREATE POLICY campuses_isolation ON campuses FOR ALL
  USING (tenant_id = erp_private.app_current_tenant_id())
  WITH CHECK (tenant_id = erp_private.app_current_tenant_id() AND erp_private.app_tenant_is_active(tenant_id));

ALTER TABLE departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE departments FORCE ROW LEVEL SECURITY;
CREATE POLICY departments_isolation ON departments FOR ALL
  USING (tenant_id = erp_private.app_current_tenant_id())
  WITH CHECK (tenant_id = erp_private.app_current_tenant_id() AND erp_private.app_tenant_is_active(tenant_id));

ALTER TABLE academic_years ENABLE ROW LEVEL SECURITY;
ALTER TABLE academic_years FORCE ROW LEVEL SECURITY;
CREATE POLICY academic_years_isolation ON academic_years FOR ALL
  USING (tenant_id = erp_private.app_current_tenant_id())
  WITH CHECK (tenant_id = erp_private.app_current_tenant_id() AND erp_private.app_tenant_is_active(tenant_id));

ALTER TABLE idempotency_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE idempotency_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY idempotency_keys_isolation ON idempotency_keys FOR ALL
  USING (tenant_id = erp_private.app_current_tenant_id())
  WITH CHECK (tenant_id = erp_private.app_current_tenant_id() AND erp_private.app_tenant_is_active(tenant_id));

ALTER TABLE outbox_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE outbox_events FORCE ROW LEVEL SECURITY;
CREATE POLICY outbox_events_isolation ON outbox_events FOR ALL
  USING (tenant_id = erp_private.app_current_tenant_id())
  WITH CHECK (tenant_id = erp_private.app_current_tenant_id() AND erp_private.app_tenant_is_active(tenant_id));

ALTER TABLE processed_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE processed_events FORCE ROW LEVEL SECURITY;
CREATE POLICY processed_events_isolation ON processed_events FOR ALL
  USING (tenant_id = erp_private.app_current_tenant_id())
  WITH CHECK (tenant_id = erp_private.app_current_tenant_id() AND erp_private.app_tenant_is_active(tenant_id));

-- Indexes that support the tenant predicate on the busiest tables.
CREATE INDEX ix_campuses_tenant_status ON campuses (tenant_id, status);
CREATE INDEX ix_academic_years_tenant_status ON academic_years (tenant_id, status);
