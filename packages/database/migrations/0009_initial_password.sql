-- 0009: set an account's first password (used by the set-password command).
-- Runs as the function owner, because users are global rows that row-level security hides from the
-- runtime role. It sets a password only when the account has none yet, and only for a person who is
-- invited to, or already active at, the named institution. It cannot reset an existing password.

CREATE FUNCTION erp_private.set_initial_password(p_tenant_slug text, p_email text, p_password_hash text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_tenant public.tenants%ROWTYPE;
  v_user public.users%ROWTYPE;
  v_membership public.institution_memberships%ROWTYPE;
BEGIN
  SELECT * INTO v_tenant FROM public.tenants t WHERE t.slug = p_tenant_slug;
  IF NOT FOUND OR NOT erp_private.app_tenant_is_active(v_tenant.id) THEN
    RETURN false;
  END IF;
  SELECT * INTO v_user FROM public.users u WHERE u.email = lower(btrim(p_email));
  IF NOT FOUND OR v_user.status NOT IN ('invited', 'active') OR v_user.password_hash IS NOT NULL THEN
    RETURN false;
  END IF;
  SELECT * INTO v_membership FROM public.institution_memberships m
    WHERE m.tenant_id = v_tenant.id AND m.user_id = v_user.id;
  IF NOT FOUND OR v_membership.status NOT IN ('invited', 'active') THEN
    RETURN false;
  END IF;

  UPDATE public.users
     SET password_hash = p_password_hash, password_updated_at = now(), failed_sign_ins = 0,
         locked_until = NULL, status = 'active'
   WHERE id = v_user.id;
  UPDATE public.institution_memberships SET status = 'active'
   WHERE id = v_membership.id AND status = 'invited';
  RETURN true;
END;
$$;

ALTER FUNCTION erp_private.set_initial_password(text, text, text) OWNER TO erp_lookup;
REVOKE ALL ON FUNCTION erp_private.set_initial_password(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION erp_private.set_initial_password(text, text, text) TO erp_app;
