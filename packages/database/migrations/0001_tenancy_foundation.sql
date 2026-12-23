-- 0001 — Tenancy and institution foundation (Master Prompt 02).
-- Owner: erp_migrator. Row-level security and privileged functions are in 0002.
-- Conventions: docs/engineering/05 §7 (UUID keys, tenant_id, composite FKs, timestamptz, numeric money).

-- ---------------------------------------------------------------------------
-- Shared trigger: keeps updated_at current on mutation.
-- ---------------------------------------------------------------------------
CREATE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- Platform: tenants (one row per institution).
-- ---------------------------------------------------------------------------
CREATE TABLE tenants (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug              text NOT NULL,
  legal_name        text NOT NULL,
  status            text NOT NULL,
  timezone          text NOT NULL,
  locale            text NOT NULL,
  currency_code     char(3) NOT NULL,
  status_changed_at timestamptz NOT NULL DEFAULT now(),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_tenants_slug UNIQUE (slug),
  CONSTRAINT ck_tenants_slug_format CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{1,61}[a-z0-9])?$'),
  CONSTRAINT ck_tenants_status CHECK (
    status IN ('provisioning', 'active', 'suspended', 'inactive', 'deletion_pending', 'archived')
  ),
  CONSTRAINT ck_tenants_legal_name CHECK (length(btrim(legal_name)) > 0),
  CONSTRAINT ck_tenants_currency CHECK (currency_code ~ '^[A-Z]{3}$')
);
CREATE TRIGGER tenants_set_updated_at BEFORE UPDATE ON tenants
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Hostnames are globally unique: a hostname resolves to exactly one institution.
CREATE TABLE tenant_domains (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants (id),
  hostname            text NOT NULL,
  verification_status text NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_tenant_domains_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_tenant_domains_hostname UNIQUE (hostname),
  CONSTRAINT ck_tenant_domains_hostname CHECK (hostname = lower(hostname) AND length(hostname) <= 253),
  CONSTRAINT ck_tenant_domains_verification CHECK (verification_status IN ('pending', 'verified', 'failed'))
);
CREATE TRIGGER tenant_domains_set_updated_at BEFORE UPDATE ON tenant_domains
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX ix_tenant_domains_tenant ON tenant_domains (tenant_id);

CREATE TABLE tenant_features (
  tenant_id    uuid NOT NULL REFERENCES tenants (id),
  feature_code text NOT NULL,
  enabled      boolean NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, feature_code),
  CONSTRAINT ck_tenant_features_code CHECK (feature_code ~ '^[a-z][a-z0-9_.]{1,79}$')
);
CREATE TRIGGER tenant_features_set_updated_at BEFORE UPDATE ON tenant_features
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Versioned institutional configuration (docs/engineering/04 §4).
CREATE TABLE tenant_settings (
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  setting_key text NOT NULL,
  value       jsonb NOT NULL,
  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, setting_key),
  CONSTRAINT ck_tenant_settings_key CHECK (setting_key ~ '^[a-z][a-z0-9_.]{1,79}$'),
  CONSTRAINT ck_tenant_settings_version CHECK (version >= 1)
);
CREATE TRIGGER tenant_settings_set_updated_at BEFORE UPDATE ON tenant_settings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Subscription lifecycle for the SaaS (not student fees; PRD §9).
CREATE TABLE tenant_subscriptions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants (id),
  plan_code    text NOT NULL,
  status       text NOT NULL,
  period_start date NOT NULL,
  period_end   date NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_tenant_subscriptions_status CHECK (status IN ('trialing', 'active', 'past_due', 'cancelled')),
  CONSTRAINT ck_tenant_subscriptions_period CHECK (period_end > period_start)
);
CREATE TRIGGER tenant_subscriptions_set_updated_at BEFORE UPDATE ON tenant_subscriptions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX ix_tenant_subscriptions_tenant_status ON tenant_subscriptions (tenant_id, status);

-- ---------------------------------------------------------------------------
-- Institution structure (tenant-owned).
-- ---------------------------------------------------------------------------
CREATE TABLE campuses (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants (id),
  code       text NOT NULL,
  name       text NOT NULL,
  status     text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_campuses_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_campuses_tenant_code UNIQUE (tenant_id, code),
  CONSTRAINT ck_campuses_code CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'),
  CONSTRAINT ck_campuses_status CHECK (status IN ('active', 'inactive'))
);
CREATE TRIGGER campuses_set_updated_at BEFORE UPDATE ON campuses
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE departments (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants (id),
  campus_id  uuid NOT NULL,
  code       text NOT NULL,
  name       text NOT NULL,
  status     text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_departments_tenant_id UNIQUE (tenant_id, id),
  -- Department codes are unique per campus, as in DATABASE-DESIGN §4.
  CONSTRAINT uq_departments_campus_code UNIQUE (tenant_id, campus_id, code),
  -- Tenant-safe relation: a department cannot point at another tenant's campus.
  CONSTRAINT fk_departments_campus_same_tenant
    FOREIGN KEY (tenant_id, campus_id) REFERENCES campuses (tenant_id, id),
  CONSTRAINT ck_departments_code CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'),
  CONSTRAINT ck_departments_status CHECK (status IN ('active', 'inactive'))
);
CREATE TRIGGER departments_set_updated_at BEFORE UPDATE ON departments
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX ix_departments_tenant_status ON departments (tenant_id, status);

CREATE TABLE academic_years (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants (id),
  code       text NOT NULL,
  starts_on  date NOT NULL,
  ends_on    date NOT NULL,
  status     text NOT NULL DEFAULT 'planned',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_academic_years_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_academic_years_tenant_code UNIQUE (tenant_id, code),
  CONSTRAINT ck_academic_years_dates CHECK (ends_on > starts_on),
  CONSTRAINT ck_academic_years_status CHECK (status IN ('planned', 'open', 'closed'))
);
CREATE TRIGGER academic_years_set_updated_at BEFORE UPDATE ON academic_years
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- Shared infrastructure (tenant-owned): idempotency, outbox, consumer dedupe.
-- ---------------------------------------------------------------------------
CREATE TABLE idempotency_keys (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants (id),
  actor_id        uuid NOT NULL,
  endpoint        text NOT NULL,
  idempotency_key text NOT NULL,
  request_hash    text NOT NULL,
  response_status integer,
  response_body   jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  CONSTRAINT uq_idempotency_keys_scope UNIQUE (tenant_id, actor_id, endpoint, idempotency_key),
  CONSTRAINT ck_idempotency_keys_expiry CHECK (expires_at > created_at),
  CONSTRAINT ck_idempotency_keys_key_len CHECK (length(idempotency_key) BETWEEN 1 AND 255)
);
CREATE INDEX ix_idempotency_keys_expires ON idempotency_keys (expires_at);

CREATE TABLE outbox_events (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants (id),
  event_type     text NOT NULL,
  aggregate_type text NOT NULL,
  aggregate_id   uuid NOT NULL,
  schema_version integer NOT NULL DEFAULT 1,
  correlation_id text NOT NULL,
  payload        jsonb NOT NULL,
  occurred_at    timestamptz NOT NULL DEFAULT now(),
  published_at   timestamptz,
  attempts       integer NOT NULL DEFAULT 0,
  CONSTRAINT ck_outbox_events_type CHECK (event_type ~ '^[a-z]+(\.[a-z_]+)+$'),
  CONSTRAINT ck_outbox_events_attempts CHECK (attempts >= 0),
  CONSTRAINT ck_outbox_events_version CHECK (schema_version >= 1)
);
CREATE INDEX ix_outbox_events_pending ON outbox_events (tenant_id, occurred_at) WHERE published_at IS NULL;

-- Consumer deduplication; tenant-scoped (docs/engineering/10 G-O).
CREATE TABLE processed_events (
  tenant_id     uuid NOT NULL REFERENCES tenants (id),
  consumer_name text NOT NULL,
  event_id      uuid NOT NULL,
  processed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, consumer_name, event_id)
);

-- ---------------------------------------------------------------------------
-- Platform audit: append-only, not tenant-scoped.
-- ---------------------------------------------------------------------------
CREATE TABLE platform_audit_logs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id         text NOT NULL,
  action           text NOT NULL,
  target_tenant_id uuid,
  reason           text NOT NULL,
  correlation_id   text NOT NULL,
  metadata         jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_platform_audit_reason CHECK (length(btrim(reason)) > 0)
);
CREATE INDEX ix_platform_audit_target ON platform_audit_logs (target_tenant_id, occurred_at);
