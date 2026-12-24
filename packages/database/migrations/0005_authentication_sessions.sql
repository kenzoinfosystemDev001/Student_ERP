-- 0005: authentication sessions and login requests (Prompt 03, Stage 3).
-- Identity is delegated to an OpenID Connect provider (Auth0 for this deployment). This migration
-- stores no passwords and no provider secrets. Session and login tokens are stored only as SHA-256
-- hashes; the raw values exist only in the browser cookie or in the login redirect.

-- ---------------------------------------------------------------------------
-- Login requests: one row per sign-in attempt. Single use, short lived.
-- ---------------------------------------------------------------------------
CREATE TABLE auth_login_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id),
  state_hash    text NOT NULL,
  nonce         text NOT NULL,
  code_verifier text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  CONSTRAINT uq_auth_login_requests_state UNIQUE (state_hash),
  CONSTRAINT ck_auth_login_requests_state CHECK (state_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT ck_auth_login_requests_expiry CHECK (expires_at > created_at)
);
CREATE INDEX ix_auth_login_requests_expiry ON auth_login_requests (expires_at);

-- ---------------------------------------------------------------------------
-- Sessions: one row per signed-in browser. Revoked by logout; expire by time.
-- ---------------------------------------------------------------------------
CREATE TABLE auth_sessions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id),
  membership_id uuid NOT NULL,
  token_hash    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  revoked_at    timestamptz,
  CONSTRAINT uq_auth_sessions_token UNIQUE (token_hash),
  CONSTRAINT fk_auth_sessions_membership FOREIGN KEY (tenant_id, membership_id)
    REFERENCES institution_memberships (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT ck_auth_sessions_token CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT ck_auth_sessions_expiry CHECK (expires_at > created_at)
);
CREATE INDEX ix_auth_sessions_membership ON auth_sessions (tenant_id, membership_id);

ALTER TABLE auth_login_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_login_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY auth_login_requests_isolation ON auth_login_requests FOR ALL
  USING (tenant_id = erp_private.app_current_tenant_id())
  WITH CHECK (tenant_id = erp_private.app_current_tenant_id() AND erp_private.app_tenant_is_active(tenant_id));

ALTER TABLE auth_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY auth_sessions_isolation ON auth_sessions FOR ALL
  USING (tenant_id = erp_private.app_current_tenant_id())
  WITH CHECK (tenant_id = erp_private.app_current_tenant_id() AND erp_private.app_tenant_is_active(tenant_id));

-- ---------------------------------------------------------------------------
-- Linking a verified sign-in to an invited or active account.
-- Runs as the BYPASSRLS owner because the user is not yet visible to the runtime role.
-- Matches only an existing invitation or membership in the same institution. Any other input
-- returns no rows, and the caller treats that as "not allowed to sign in" without saying why.
-- ---------------------------------------------------------------------------
CREATE FUNCTION erp_private.link_login_identity(p_tenant_id uuid, p_email text, p_subject text)
RETURNS TABLE (user_id uuid, membership_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_user public.users%ROWTYPE;
  v_membership public.institution_memberships%ROWTYPE;
BEGIN
  IF p_subject IS NULL OR length(p_subject) = 0 OR NOT erp_private.app_tenant_is_active(p_tenant_id) THEN
    RETURN;
  END IF;

  SELECT * INTO v_user FROM public.users u WHERE u.email = lower(btrim(p_email));
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT * INTO v_membership FROM public.institution_memberships m
    WHERE m.tenant_id = p_tenant_id AND m.user_id = v_user.id;
  IF NOT FOUND OR v_membership.status NOT IN ('invited', 'active') THEN
    RETURN;
  END IF;
  IF v_user.status NOT IN ('invited', 'active') THEN
    RETURN;
  END IF;

  IF v_user.external_subject IS NULL THEN
    UPDATE public.users SET external_subject = p_subject, status = 'active' WHERE id = v_user.id;
  ELSIF v_user.external_subject <> p_subject THEN
    RAISE EXCEPTION 'this identity is not linked to the account' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF v_membership.status = 'invited' THEN
    UPDATE public.institution_memberships SET status = 'active' WHERE id = v_membership.id;
  END IF;

  RETURN QUERY SELECT v_user.id, v_membership.id;
END;
$$;

ALTER FUNCTION erp_private.link_login_identity(uuid, text, text) OWNER TO erp_lookup;
REVOKE ALL ON FUNCTION erp_private.link_login_identity(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION erp_private.link_login_identity(uuid, text, text) TO erp_app;

-- ---------------------------------------------------------------------------
-- Finding or inviting a user by email. Users are global (one row per person), but RLS only
-- shows a user inside an institution that has a membership for them. The owner performs the
-- lookup so an administrator can invite an existing person into a second institution.
-- ---------------------------------------------------------------------------
CREATE FUNCTION erp_private.find_or_invite_user(p_email text, p_display_name text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_email text := lower(btrim(p_email));
  v_id uuid;
BEGIN
  SELECT u.id INTO v_id FROM public.users u WHERE u.email = v_email;
  IF v_id IS NULL THEN
    INSERT INTO public.users (email, display_name, status)
    VALUES (v_email, p_display_name, 'invited')
    RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END;
$$;

ALTER FUNCTION erp_private.find_or_invite_user(text, text) OWNER TO erp_lookup;
REVOKE ALL ON FUNCTION erp_private.find_or_invite_user(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION erp_private.find_or_invite_user(text, text) TO erp_app;

-- ---------------------------------------------------------------------------
-- Privileges.
-- ---------------------------------------------------------------------------
GRANT SELECT, INSERT, DELETE ON auth_login_requests TO erp_app;
GRANT SELECT, INSERT ON auth_sessions TO erp_app;
GRANT UPDATE (revoked_at) ON auth_sessions TO erp_app;
GRANT DELETE ON auth_sessions TO erp_app;

GRANT SELECT, INSERT, UPDATE ON users TO erp_lookup;
GRANT SELECT, UPDATE ON institution_memberships TO erp_lookup;
