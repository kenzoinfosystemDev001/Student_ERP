-- 0006: application details (Prompt 04, admissions slice 2).
-- Personal details, academic qualifications and guardian information for an application. Like the
-- programme choices, these can change only while the application is DRAFT (trigger below), so a
-- submitted application is never edited in place. Every table is tenant isolated with forced RLS.

-- ---------------------------------------------------------------------------
-- Personal details: one row per application.
-- ---------------------------------------------------------------------------
CREATE TABLE application_personal_details (
  tenant_id       uuid NOT NULL REFERENCES tenants (id),
  application_id  uuid NOT NULL,
  date_of_birth   date NOT NULL,
  gender          text NOT NULL,
  nationality     text NOT NULL,
  address_line    text NOT NULL,
  city            text NOT NULL,
  state           text NOT NULL,
  postal_code     text NOT NULL,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, application_id),
  CONSTRAINT fk_application_personal_application FOREIGN KEY (tenant_id, application_id)
    REFERENCES admission_applications (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT ck_application_personal_gender CHECK (gender IN ('female', 'male', 'other', 'undisclosed')),
  CONSTRAINT ck_application_personal_dob CHECK (date_of_birth BETWEEN DATE '1950-01-01' AND DATE '2100-12-31'),
  CONSTRAINT ck_application_personal_text CHECK (
    length(btrim(nationality)) BETWEEN 1 AND 100
    AND length(btrim(address_line)) BETWEEN 1 AND 300
    AND length(btrim(city)) BETWEEN 1 AND 100
    AND length(btrim(state)) BETWEEN 1 AND 100),
  CONSTRAINT ck_application_personal_postal CHECK (postal_code ~ '^[0-9A-Za-z -]{3,10}$')
);

-- ---------------------------------------------------------------------------
-- Academic qualifications: at most one row per qualification level per application.
-- ---------------------------------------------------------------------------
CREATE TABLE application_academic_records (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants (id),
  application_id        uuid NOT NULL,
  qualification         text NOT NULL,
  institution_name      text NOT NULL,
  board_or_university   text NOT NULL,
  year_of_passing       smallint NOT NULL,
  percentage            numeric(5, 2),
  CONSTRAINT uq_application_academic_qualification UNIQUE (tenant_id, application_id, qualification),
  CONSTRAINT fk_application_academic_application FOREIGN KEY (tenant_id, application_id)
    REFERENCES admission_applications (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT ck_application_academic_qualification CHECK (qualification IN (
    'class_10', 'class_12', 'diploma', 'bachelors', 'masters', 'other')),
  CONSTRAINT ck_application_academic_text CHECK (
    length(btrim(institution_name)) BETWEEN 1 AND 200
    AND length(btrim(board_or_university)) BETWEEN 1 AND 200),
  CONSTRAINT ck_application_academic_year CHECK (year_of_passing BETWEEN 1950 AND 2100),
  CONSTRAINT ck_application_academic_percentage CHECK (percentage IS NULL OR percentage BETWEEN 0 AND 100)
);

-- ---------------------------------------------------------------------------
-- Guardian: one row per application.
-- ---------------------------------------------------------------------------
CREATE TABLE application_guardians (
  tenant_id       uuid NOT NULL REFERENCES tenants (id),
  application_id  uuid NOT NULL,
  relation        text NOT NULL,
  full_name       text NOT NULL,
  mobile          text NOT NULL,
  email           text,
  occupation      text NOT NULL,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, application_id),
  CONSTRAINT fk_application_guardian_application FOREIGN KEY (tenant_id, application_id)
    REFERENCES admission_applications (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT ck_application_guardian_relation CHECK (relation IN ('father', 'mother', 'legal_guardian', 'other')),
  CONSTRAINT ck_application_guardian_text CHECK (
    length(btrim(full_name)) BETWEEN 1 AND 100 AND length(btrim(occupation)) BETWEEN 1 AND 100),
  CONSTRAINT ck_application_guardian_mobile CHECK (mobile ~ '^\+?[0-9]{7,15}$'),
  CONSTRAINT ck_application_guardian_email CHECK (email IS NULL OR (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254))
);

-- ---------------------------------------------------------------------------
-- Draft-only rule: these rows may be added, changed or removed only while the application is DRAFT.
-- ---------------------------------------------------------------------------
CREATE FUNCTION application_details_require_draft() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
  v_status text;
BEGIN
  SELECT a.status INTO v_status FROM public.admission_applications a
    WHERE a.tenant_id = CASE WHEN TG_OP = 'DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END
      AND a.id = CASE WHEN TG_OP = 'DELETE' THEN OLD.application_id ELSE NEW.application_id END;
  IF v_status IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'application details can be changed only while the application is DRAFT'
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER application_personal_details_draft_only BEFORE INSERT OR UPDATE OR DELETE ON application_personal_details
  FOR EACH ROW EXECUTE FUNCTION application_details_require_draft();
CREATE TRIGGER application_academic_records_draft_only BEFORE INSERT OR UPDATE OR DELETE ON application_academic_records
  FOR EACH ROW EXECUTE FUNCTION application_details_require_draft();
CREATE TRIGGER application_guardians_draft_only BEFORE INSERT OR UPDATE OR DELETE ON application_guardians
  FOR EACH ROW EXECUTE FUNCTION application_details_require_draft();

-- ---------------------------------------------------------------------------
-- Row-level security: same tenant rule as the other tenant tables.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['application_personal_details', 'application_academic_records', 'application_guardians']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR ALL USING (tenant_id = erp_private.app_current_tenant_id()) '
      'WITH CHECK (tenant_id = erp_private.app_current_tenant_id() AND erp_private.app_tenant_is_active(tenant_id))',
      t || '_isolation', t);
  END LOOP;
END
$$;

GRANT SELECT, INSERT, UPDATE, DELETE ON application_personal_details TO erp_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON application_academic_records TO erp_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON application_guardians TO erp_app;
