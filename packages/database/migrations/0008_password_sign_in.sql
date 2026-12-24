-- 0008: password sign-in (username and password), with lockout after repeated failures.
-- Adds a password hash and failure tracking to users, and two privileged functions the runtime
-- role uses to check a sign-in. Users are global rows, so the lookup runs as the function owner,
-- the same way identity linking does in 0005. The hash is a salted scrypt string, never the password.

ALTER TABLE users
  ADD COLUMN password_hash text,
  ADD COLUMN password_updated_at timestamptz,
  ADD COLUMN failed_sign_ins integer NOT NULL DEFAULT 0,
  ADD COLUMN locked_until timestamptz,
  ADD CONSTRAINT ck_users_password_hash CHECK (password_hash IS NULL OR password_hash LIKE 'scrypt$%'),
  ADD CONSTRAINT ck_users_failed_sign_ins CHECK (failed_sign_ins BETWEEN 0 AND 100);

-- Returns the account and its membership in one institution, for a sign-in check.
CREATE FUNCTION erp_private.password_sign_in_lookup(p_tenant_id uuid, p_email text)
RETURNS TABLE (user_id uuid, membership_id uuid, password_hash text, locked_until timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_user public.users%ROWTYPE;
  v_membership public.institution_memberships%ROWTYPE;
BEGIN
  IF NOT erp_private.app_tenant_is_active(p_tenant_id) THEN
    RETURN;
  END IF;
  SELECT * INTO v_user FROM public.users u WHERE u.email = lower(btrim(p_email));
  IF NOT FOUND OR v_user.status NOT IN ('invited', 'active') THEN
    RETURN;
  END IF;
  SELECT * INTO v_membership FROM public.institution_memberships m
    WHERE m.tenant_id = p_tenant_id AND m.user_id = v_user.id;
  IF NOT FOUND OR v_membership.status <> 'active' THEN
    RETURN;
  END IF;
  RETURN QUERY SELECT v_user.id, v_membership.id, v_user.password_hash, v_user.locked_until;
END;
$$;

ALTER FUNCTION erp_private.password_sign_in_lookup(uuid, text) OWNER TO erp_lookup;
REVOKE ALL ON FUNCTION erp_private.password_sign_in_lookup(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION erp_private.password_sign_in_lookup(uuid, text) TO erp_app;

-- Records a failed attempt. Five failures in a row lock the account for fifteen minutes.
CREATE FUNCTION erp_private.record_password_failure(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  UPDATE public.users
     SET failed_sign_ins = CASE WHEN failed_sign_ins + 1 >= 5 THEN 0 ELSE failed_sign_ins + 1 END,
         locked_until = CASE WHEN failed_sign_ins + 1 >= 5 THEN now() + interval '15 minutes' ELSE locked_until END
   WHERE id = p_user_id;
END;
$$;

ALTER FUNCTION erp_private.record_password_failure(uuid) OWNER TO erp_lookup;
REVOKE ALL ON FUNCTION erp_private.record_password_failure(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION erp_private.record_password_failure(uuid) TO erp_app;

-- Clears the failure count after a successful sign-in.
CREATE FUNCTION erp_private.clear_password_failures(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  UPDATE public.users SET failed_sign_ins = 0, locked_until = NULL WHERE id = p_user_id;
END;
$$;

ALTER FUNCTION erp_private.clear_password_failures(uuid) OWNER TO erp_lookup;
REVOKE ALL ON FUNCTION erp_private.clear_password_failures(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION erp_private.clear_password_failures(uuid) TO erp_app;

-- The runtime role may read account rows but never the credential or lockout columns. The table
-- grant from 0003 is narrowed to the columns the application reads.
REVOKE SELECT ON users FROM erp_app;
GRANT SELECT (id, email, display_name, status, external_subject, created_at, updated_at) ON users TO erp_app;
