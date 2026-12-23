-- Bootstrap database roles. Run ONCE per cluster by a superuser or cluster administrator,
-- then once per database as the same administrator for schema privileges.
--
-- This script creates roles only. It sets NO passwords. Set passwords separately from the
-- secret store (Secrets Manager or a git-ignored local file), never in this repository:
--   ALTER ROLE erp_app LOGIN PASSWORD '<from secret store>';
--
-- Idempotent: safe to re-run.

-- Non-login role that owns the SECURITY DEFINER functions. Holds BYPASSRLS, so it must never
-- be granted LOGIN or used for application connections (docs/engineering/04 §9).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_lookup') THEN
    CREATE ROLE erp_lookup NOLOGIN NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_migrator') THEN
    CREATE ROLE erp_migrator LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    CREATE ROLE erp_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_platform_admin') THEN
    CREATE ROLE erp_platform_admin LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
END
$$;

-- Hard guarantees for the runtime and platform roles, re-asserted on every run.
ALTER ROLE erp_app NOBYPASSRLS NOINHERIT;
ALTER ROLE erp_platform_admin NOBYPASSRLS NOINHERIT;
ALTER ROLE erp_migrator NOBYPASSRLS;

-- The migration role must be able to assign the BYPASSRLS function owner.
GRANT erp_lookup TO erp_migrator;

-- The role running this script must be able to SET ROLE erp_lookup to assign it ownership of the
-- private schema (PostgreSQL 16+ grants this to the creator of a role; this makes it explicit).
GRANT erp_lookup TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;

-- Run in each database (after connecting to it as the administrator):
-- PostgreSQL 15+ no longer grants CREATE on the public schema to everyone.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CREATE, USAGE ON SCHEMA public TO erp_migrator;
GRANT USAGE ON SCHEMA public TO erp_app, erp_platform_admin, erp_lookup;

-- Private schema for SECURITY DEFINER functions. Owned by the BYPASSRLS non-login role, so that
-- ALTER FUNCTION ... OWNER TO erp_lookup is valid and no other role gains rights in public.
CREATE SCHEMA IF NOT EXISTS erp_private AUTHORIZATION erp_lookup;
-- Grants on erp_private must be issued by its owner. A cluster administrator that does not own the
-- schema (for example a managed-service owner role) would otherwise grant nothing, silently.
SET ROLE erp_lookup;
GRANT USAGE ON SCHEMA erp_private TO erp_app, erp_platform_admin, erp_migrator;
GRANT CREATE ON SCHEMA erp_private TO erp_migrator;
RESET ROLE;

-- Runtime roles resolve unqualified helper names through erp_private as well as public.
ALTER ROLE erp_app SET search_path = public, erp_private;
ALTER ROLE erp_platform_admin SET search_path = public, erp_private;
