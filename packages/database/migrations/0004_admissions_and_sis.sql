-- 0004: admissions and student information system foundation (Prompt 04, Stage 2).
-- Provider-independent. Applicants are data only: no applicant login, credential or verification
-- workflow exists yet. Status transitions are enforced here; WHO may perform a transition is
-- enforced by the API permission layer (Prompt 03 Stages 4-5), not by this migration.
-- Not in this migration (later migrations): documents, eligibility, merit lists, offers,
-- payments, import jobs. See docs/engineering/PROMPT_04_DOMAIN_AND_REQUIREMENT_ANALYSIS.md.

-- ---------------------------------------------------------------------------
-- Status reference data. Transitions are data, not code, so they can be reviewed and tested.
-- ---------------------------------------------------------------------------
CREATE TABLE admission_statuses (
  code        text PRIMARY KEY,
  is_terminal boolean NOT NULL DEFAULT false,
  CONSTRAINT ck_admission_statuses_code CHECK (code ~ '^[A-Z][A-Z_]{1,40}$')
);

CREATE TABLE admission_status_transitions (
  from_status text NOT NULL REFERENCES admission_statuses (code),
  to_status   text NOT NULL REFERENCES admission_statuses (code),
  PRIMARY KEY (from_status, to_status),
  CONSTRAINT ck_admission_transition_not_self CHECK (from_status <> to_status)
);

INSERT INTO admission_statuses (code, is_terminal) VALUES
  ('DRAFT', false), ('SUBMITTED', false), ('PAYMENT_PENDING', false), ('PAYMENT_CONFIRMED', false),
  ('DOCUMENTS_PENDING', false), ('UNDER_VERIFICATION', false), ('DOCUMENTS_REJECTED', false),
  ('ELIGIBILITY_PENDING', false), ('ELIGIBLE', false), ('INELIGIBLE', false), ('UNDER_REVIEW', false),
  ('SHORTLISTED', false), ('SELECTED', false), ('WAITLISTED', false), ('OFFER_ISSUED', false),
  ('OFFER_ACCEPTED', false), ('OFFER_DECLINED', true), ('ADMISSION_CONFIRMED', false),
  ('ENROLLED', true), ('REJECTED', true), ('WITHDRAWN', true), ('EXPIRED', true);

INSERT INTO admission_status_transitions (from_status, to_status) VALUES
  ('DRAFT', 'SUBMITTED'), ('DRAFT', 'WITHDRAWN'),
  ('SUBMITTED', 'PAYMENT_PENDING'), ('SUBMITTED', 'DOCUMENTS_PENDING'), ('SUBMITTED', 'WITHDRAWN'),
  ('PAYMENT_PENDING', 'PAYMENT_CONFIRMED'), ('PAYMENT_PENDING', 'WITHDRAWN'),
  ('PAYMENT_CONFIRMED', 'DOCUMENTS_PENDING'), ('PAYMENT_CONFIRMED', 'WITHDRAWN'),
  ('DOCUMENTS_PENDING', 'UNDER_VERIFICATION'), ('DOCUMENTS_PENDING', 'WITHDRAWN'),
  ('UNDER_VERIFICATION', 'DOCUMENTS_REJECTED'), ('UNDER_VERIFICATION', 'ELIGIBILITY_PENDING'),
  ('UNDER_VERIFICATION', 'WITHDRAWN'),
  ('DOCUMENTS_REJECTED', 'DOCUMENTS_PENDING'), ('DOCUMENTS_REJECTED', 'WITHDRAWN'),
  ('ELIGIBILITY_PENDING', 'ELIGIBLE'), ('ELIGIBILITY_PENDING', 'INELIGIBLE'),
  ('ELIGIBILITY_PENDING', 'WITHDRAWN'),
  ('INELIGIBLE', 'ELIGIBLE'),
  ('ELIGIBLE', 'UNDER_REVIEW'), ('ELIGIBLE', 'WITHDRAWN'),
  ('UNDER_REVIEW', 'SHORTLISTED'), ('UNDER_REVIEW', 'SELECTED'), ('UNDER_REVIEW', 'WAITLISTED'),
  ('UNDER_REVIEW', 'REJECTED'), ('UNDER_REVIEW', 'WITHDRAWN'),
  ('SHORTLISTED', 'SELECTED'), ('SHORTLISTED', 'WAITLISTED'), ('SHORTLISTED', 'REJECTED'),
  ('SHORTLISTED', 'WITHDRAWN'),
  ('WAITLISTED', 'SELECTED'), ('WAITLISTED', 'REJECTED'), ('WAITLISTED', 'WITHDRAWN'),
  ('SELECTED', 'OFFER_ISSUED'), ('SELECTED', 'WITHDRAWN'),
  ('OFFER_ISSUED', 'OFFER_ACCEPTED'), ('OFFER_ISSUED', 'OFFER_DECLINED'),
  ('OFFER_ISSUED', 'EXPIRED'), ('OFFER_ISSUED', 'WITHDRAWN'),
  ('OFFER_ACCEPTED', 'ADMISSION_CONFIRMED'),
  ('ADMISSION_CONFIRMED', 'ENROLLED');

CREATE TABLE student_statuses (
  code        text PRIMARY KEY,
  is_terminal boolean NOT NULL DEFAULT false,
  CONSTRAINT ck_student_statuses_code CHECK (code ~ '^[A-Z][A-Z_]{1,40}$')
);

CREATE TABLE student_status_transitions (
  from_status text NOT NULL REFERENCES student_statuses (code),
  to_status   text NOT NULL REFERENCES student_statuses (code),
  PRIMARY KEY (from_status, to_status),
  CONSTRAINT ck_student_transition_not_self CHECK (from_status <> to_status)
);

INSERT INTO student_statuses (code, is_terminal) VALUES
  ('ADMITTED', false), ('ACTIVE', false), ('ON_LEAVE', false), ('SUSPENDED', false),
  ('TRANSFERRED', true), ('WITHDRAWN', true), ('GRADUATED', false), ('ALUMNI', true);

INSERT INTO student_status_transitions (from_status, to_status) VALUES
  ('ADMITTED', 'ACTIVE'),
  ('ACTIVE', 'ON_LEAVE'), ('ON_LEAVE', 'ACTIVE'),
  ('ACTIVE', 'SUSPENDED'), ('SUSPENDED', 'ACTIVE'),
  ('ACTIVE', 'TRANSFERRED'), ('ACTIVE', 'WITHDRAWN'), ('ACTIVE', 'GRADUATED'),
  ('GRADUATED', 'ALUMNI');

-- ---------------------------------------------------------------------------
-- Identifier counters. Atomic increment under concurrency (row lock inside one statement).
-- ---------------------------------------------------------------------------
CREATE TABLE identifier_counters (
  tenant_id  uuid NOT NULL REFERENCES tenants (id),
  scope_key  text NOT NULL,
  next_value bigint NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, scope_key),
  CONSTRAINT ck_identifier_counters_scope CHECK (scope_key ~ '^[a-z][a-z0-9_:.-]{1,120}$'),
  CONSTRAINT ck_identifier_counters_next CHECK (next_value >= 1)
);

-- Returns the next value for a scope in the current tenant. A null tenant context fails closed
-- (the tenant_id NOT NULL constraint rejects the insert).
CREATE FUNCTION erp_private.next_identifier_value(p_scope text) RETURNS bigint
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
  v_value bigint;
BEGIN
  INSERT INTO public.identifier_counters AS c (tenant_id, scope_key, next_value)
  VALUES (erp_private.app_current_tenant_id(), p_scope, 2)
  ON CONFLICT (tenant_id, scope_key) DO UPDATE SET next_value = c.next_value + 1
  RETURNING c.next_value - 1 INTO v_value;
  RETURN v_value;
END;
$$;

-- The acting user and a change reason are optional transaction settings supplied by the API.
-- Trigger-written history rows read them; an empty value means "not recorded".
CREATE FUNCTION erp_private.current_actor_user_id() RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $$
  SELECT NULLIF(current_setting('app.actor_user_id', true), '')::uuid
$$;

CREATE FUNCTION erp_private.current_change_reason() RETURNS text
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $$
  SELECT NULLIF(current_setting('app.change_reason', true), '')
$$;

-- Needed for composite foreign keys that also check the campus of a department.
CREATE UNIQUE INDEX uq_departments_tenant_campus_id ON departments (tenant_id, campus_id, id);

-- ---------------------------------------------------------------------------
-- Admission sessions and offerings.
-- ---------------------------------------------------------------------------
CREATE TABLE admission_sessions (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id               uuid NOT NULL REFERENCES tenants (id),
  academic_year_id        uuid NOT NULL,
  code                    text NOT NULL,
  name                    text NOT NULL,
  status                  text NOT NULL DEFAULT 'draft',
  currency                char(3) NOT NULL,
  application_opens_on    date NOT NULL,
  application_closes_on   date NOT NULL,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_admission_sessions_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_admission_sessions_tenant_code UNIQUE (tenant_id, code),
  CONSTRAINT fk_admission_sessions_year FOREIGN KEY (tenant_id, academic_year_id)
    REFERENCES academic_years (tenant_id, id),
  CONSTRAINT ck_admission_sessions_code CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{1,31}$'),
  CONSTRAINT ck_admission_sessions_name CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  CONSTRAINT ck_admission_sessions_status CHECK (status IN ('draft', 'open', 'closed', 'archived')),
  CONSTRAINT ck_admission_sessions_currency CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT ck_admission_sessions_window CHECK (application_opens_on <= application_closes_on)
);

CREATE TRIGGER admission_sessions_set_updated_at BEFORE UPDATE ON admission_sessions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE admission_offerings (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants (id),
  admission_session_id  uuid NOT NULL,
  campus_id             uuid NOT NULL,
  department_id         uuid NOT NULL,
  code                  text NOT NULL,
  name                  text NOT NULL,
  program_level         text NOT NULL,
  selection_method      text NOT NULL DEFAULT 'merit',
  seats_total           integer NOT NULL,
  application_fee_minor bigint NOT NULL DEFAULT 0,
  status                text NOT NULL DEFAULT 'draft',
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_admission_offerings_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_admission_offerings_session_id UNIQUE (tenant_id, admission_session_id, id),
  CONSTRAINT uq_admission_offerings_session_code UNIQUE (tenant_id, admission_session_id, code),
  CONSTRAINT fk_admission_offerings_session FOREIGN KEY (tenant_id, admission_session_id)
    REFERENCES admission_sessions (tenant_id, id),
  CONSTRAINT fk_admission_offerings_department FOREIGN KEY (tenant_id, campus_id, department_id)
    REFERENCES departments (tenant_id, campus_id, id),
  CONSTRAINT ck_admission_offerings_code CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{1,31}$'),
  CONSTRAINT ck_admission_offerings_name CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  CONSTRAINT ck_admission_offerings_level CHECK (program_level IN (
    'undergraduate', 'postgraduate', 'diploma', 'certificate', 'doctoral', 'professional', 'vocational')),
  CONSTRAINT ck_admission_offerings_selection CHECK (selection_method IN (
    'merit', 'entrance_exam', 'interview', 'combined', 'manual')),
  CONSTRAINT ck_admission_offerings_seats CHECK (seats_total >= 0),
  CONSTRAINT ck_admission_offerings_fee CHECK (application_fee_minor >= 0),
  CONSTRAINT ck_admission_offerings_status CHECK (status IN ('draft', 'open', 'closed'))
);

CREATE TRIGGER admission_offerings_set_updated_at BEFORE UPDATE ON admission_offerings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- Applicants (public identity, per institution) and enquiries (CRM lead).
-- ---------------------------------------------------------------------------
CREATE TABLE applicants (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenants (id),
  first_name           text NOT NULL,
  last_name            text NOT NULL,
  email                text NOT NULL,
  mobile               text,
  email_verified_at    timestamptz,
  mobile_verified_at   timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_applicants_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT ck_applicants_email CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254),
  CONSTRAINT ck_applicants_names CHECK (length(btrim(first_name)) BETWEEN 1 AND 100
    AND length(btrim(last_name)) BETWEEN 1 AND 100),
  CONSTRAINT ck_applicants_mobile CHECK (mobile IS NULL OR mobile ~ '^\+?[0-9]{7,15}$')
);
CREATE UNIQUE INDEX uq_applicants_tenant_email ON applicants (tenant_id, email);

CREATE TRIGGER applicants_set_updated_at BEFORE UPDATE ON applicants
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE admission_enquiries (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                 uuid NOT NULL REFERENCES tenants (id),
  admission_session_id      uuid,
  offering_id               uuid,
  counsellor_membership_id  uuid,
  first_name                text NOT NULL,
  last_name                 text NOT NULL,
  email                     text,
  mobile                    text,
  source                    text NOT NULL,
  follow_up_on              date,
  status                    text NOT NULL DEFAULT 'new',
  internal_notes            text NOT NULL DEFAULT '',
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_admission_enquiries_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_admission_enquiries_session FOREIGN KEY (tenant_id, admission_session_id)
    REFERENCES admission_sessions (tenant_id, id),
  CONSTRAINT fk_admission_enquiries_offering FOREIGN KEY (tenant_id, admission_session_id, offering_id)
    REFERENCES admission_offerings (tenant_id, admission_session_id, id),
  CONSTRAINT fk_admission_enquiries_counsellor FOREIGN KEY (tenant_id, counsellor_membership_id)
    REFERENCES institution_memberships (tenant_id, id),
  CONSTRAINT ck_admission_enquiries_offering_needs_session CHECK (offering_id IS NULL OR admission_session_id IS NOT NULL),
  CONSTRAINT ck_admission_enquiries_contact CHECK (email IS NOT NULL OR mobile IS NOT NULL),
  CONSTRAINT ck_admission_enquiries_email CHECK (email IS NULL OR (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254)),
  CONSTRAINT ck_admission_enquiries_source CHECK (source IN (
    'website', 'walk_in', 'referral', 'education_fair', 'social_media', 'advertisement', 'counsellor', 'other')),
  CONSTRAINT ck_admission_enquiries_status CHECK (status IN ('new', 'contacted', 'interested', 'converted', 'lost')),
  CONSTRAINT ck_admission_enquiries_notes CHECK (length(internal_notes) <= 10000)
);

CREATE TRIGGER admission_enquiries_set_updated_at BEFORE UPDATE ON admission_enquiries
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- Applications. Content is fixed after submission by privilege (only status and submitted_at are
-- updatable by the runtime role); transitions are checked by the trigger below.
-- ---------------------------------------------------------------------------
CREATE TABLE admission_applications (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants (id),
  application_number    text NOT NULL,
  applicant_id          uuid NOT NULL,
  admission_session_id  uuid NOT NULL,
  enquiry_id            uuid,
  status                text NOT NULL DEFAULT 'DRAFT' REFERENCES admission_statuses (code),
  submitted_at          timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_admission_applications_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_admission_applications_tenant_number UNIQUE (tenant_id, application_number),
  CONSTRAINT uq_admission_applications_tenant_session_id UNIQUE (tenant_id, id, admission_session_id),
  CONSTRAINT uq_admission_applications_link UNIQUE (tenant_id, admission_session_id, id, applicant_id),
  CONSTRAINT fk_admission_applications_applicant FOREIGN KEY (tenant_id, applicant_id)
    REFERENCES applicants (tenant_id, id),
  CONSTRAINT fk_admission_applications_session FOREIGN KEY (tenant_id, admission_session_id)
    REFERENCES admission_sessions (tenant_id, id),
  CONSTRAINT fk_admission_applications_enquiry FOREIGN KEY (tenant_id, enquiry_id)
    REFERENCES admission_enquiries (tenant_id, id),
  CONSTRAINT ck_admission_applications_number CHECK (application_number ~ '^[A-Z0-9][A-Z0-9/-]{2,40}$'),
  -- Only a submitted application carries submitted_at. A draft may be withdrawn without submission.
  CONSTRAINT ck_admission_applications_submitted CHECK (status IN ('DRAFT', 'WITHDRAWN') OR submitted_at IS NOT NULL)
);

-- Duplicate rule: one open application per applicant per session. Rejected, withdrawn, expired and
-- declined applications do not block a new one (reapplication).
CREATE UNIQUE INDEX uq_applications_one_open_per_session ON admission_applications (tenant_id, applicant_id, admission_session_id)
  WHERE status NOT IN ('REJECTED', 'WITHDRAWN', 'EXPIRED', 'OFFER_DECLINED');

CREATE TRIGGER admission_applications_set_updated_at BEFORE UPDATE ON admission_applications
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Up to 10 programme preferences per application, all from the application's own session.
CREATE TABLE application_program_choices (
  tenant_id             uuid NOT NULL REFERENCES tenants (id),
  application_id        uuid NOT NULL,
  admission_session_id  uuid NOT NULL,
  offering_id           uuid NOT NULL,
  preference_rank       smallint NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (application_id, offering_id),
  CONSTRAINT uq_application_choices_rank UNIQUE (application_id, preference_rank),
  CONSTRAINT fk_application_choices_application FOREIGN KEY (tenant_id, application_id, admission_session_id)
    REFERENCES admission_applications (tenant_id, id, admission_session_id) ON DELETE CASCADE,
  CONSTRAINT fk_application_choices_offering FOREIGN KEY (tenant_id, admission_session_id, offering_id)
    REFERENCES admission_offerings (tenant_id, admission_session_id, id),
  CONSTRAINT ck_application_choices_rank CHECK (preference_rank BETWEEN 1 AND 10)
);
CREATE INDEX ix_application_choices_tenant_offering ON application_program_choices (tenant_id, offering_id);

CREATE TABLE admission_status_history (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants (id),
  application_id uuid NOT NULL,
  from_status    text,
  to_status      text NOT NULL REFERENCES admission_statuses (code),
  actor_user_id  uuid REFERENCES users (id),
  reason         text,
  occurred_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_admission_history_application FOREIGN KEY (tenant_id, application_id)
    REFERENCES admission_applications (tenant_id, id)
);
CREATE INDEX ix_admission_history_application ON admission_status_history (tenant_id, application_id, occurred_at);

-- ---------------------------------------------------------------------------
-- Student information system.
-- ---------------------------------------------------------------------------
CREATE TABLE students (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants (id),
  student_number      text NOT NULL,
  origin_applicant_id uuid NOT NULL,
  first_name          text NOT NULL,
  last_name           text NOT NULL,
  email               text,
  mobile              text,
  date_of_birth       date,
  status              text NOT NULL DEFAULT 'ADMITTED' REFERENCES student_statuses (code),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_students_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_students_tenant_id_applicant UNIQUE (tenant_id, id, origin_applicant_id),
  CONSTRAINT uq_students_tenant_number UNIQUE (tenant_id, student_number),
  CONSTRAINT uq_students_one_per_applicant UNIQUE (tenant_id, origin_applicant_id),
  CONSTRAINT fk_students_applicant FOREIGN KEY (tenant_id, origin_applicant_id)
    REFERENCES applicants (tenant_id, id),
  CONSTRAINT ck_students_number CHECK (student_number ~ '^[A-Z0-9][A-Z0-9/-]{2,40}$'),
  CONSTRAINT ck_students_names CHECK (length(btrim(first_name)) BETWEEN 1 AND 100
    AND length(btrim(last_name)) BETWEEN 1 AND 100),
  CONSTRAINT ck_students_email CHECK (email IS NULL OR email = lower(btrim(email)))
);

CREATE TRIGGER students_set_updated_at BEFORE UPDATE ON students
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- An enrollment is the only link from an admission application to a student. One per application
-- (idempotency) and one per student per session. The composite foreign keys tie the student, the
-- application and the applicant together, so the enrollment cannot point at someone else's record.
CREATE TABLE student_enrollments (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                 uuid NOT NULL REFERENCES tenants (id),
  student_id                uuid NOT NULL,
  applicant_id              uuid NOT NULL,
  admission_application_id  uuid NOT NULL,
  admission_session_id      uuid NOT NULL,
  offering_id               uuid NOT NULL,
  status                    text NOT NULL DEFAULT 'active',
  enrolled_at               timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_student_enrollments_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_student_enrollments_application UNIQUE (tenant_id, admission_application_id),
  CONSTRAINT uq_student_enrollments_student_session UNIQUE (tenant_id, student_id, admission_session_id),
  CONSTRAINT fk_student_enrollments_student FOREIGN KEY (tenant_id, student_id, applicant_id)
    REFERENCES students (tenant_id, id, origin_applicant_id),
  CONSTRAINT fk_student_enrollments_application FOREIGN KEY (tenant_id, admission_session_id, admission_application_id, applicant_id)
    REFERENCES admission_applications (tenant_id, admission_session_id, id, applicant_id),
  CONSTRAINT fk_student_enrollments_offering FOREIGN KEY (tenant_id, admission_session_id, offering_id)
    REFERENCES admission_offerings (tenant_id, admission_session_id, id),
  CONSTRAINT ck_student_enrollments_status CHECK (status IN ('active', 'cancelled'))
);
CREATE INDEX ix_student_enrollments_student ON student_enrollments (tenant_id, student_id);

-- ---------------------------------------------------------------------------
-- Append-only history for statuses and profile changes.
-- ---------------------------------------------------------------------------
CREATE TABLE student_status_history (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id),
  student_id    uuid NOT NULL,
  from_status   text,
  to_status     text NOT NULL REFERENCES student_statuses (code),
  actor_user_id uuid REFERENCES users (id),
  reason        text,
  occurred_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_student_status_history_student FOREIGN KEY (tenant_id, student_id)
    REFERENCES students (tenant_id, id)
);
CREATE INDEX ix_student_status_history_student ON student_status_history (tenant_id, student_id, occurred_at);

-- Stores the field name and the values as the actor provided them. Sensitive values are restricted
-- by the API (students.sensitive_data.read); the database does not decide who may read them.
CREATE TABLE student_profile_history (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id),
  student_id    uuid NOT NULL,
  field_name    text NOT NULL,
  old_value     text,
  new_value     text,
  actor_user_id uuid REFERENCES users (id),
  reason        text,
  occurred_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_student_profile_history_student FOREIGN KEY (tenant_id, student_id)
    REFERENCES students (tenant_id, id),
  CONSTRAINT ck_student_profile_history_field CHECK (field_name ~ '^[a-z][a-z_]{1,63}$')
);
CREATE INDEX ix_student_profile_history_student ON student_profile_history (tenant_id, student_id, occurred_at);

-- ---------------------------------------------------------------------------
-- Application triggers.
-- ---------------------------------------------------------------------------

-- Validates creation and status changes. Writes submitted_at when an application is submitted.
CREATE FUNCTION admission_applications_validate() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
  v_session_status text;
  v_opens date;
  v_closes date;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'an application must start as DRAFT' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.admission_status_transitions t
    WHERE t.from_status = OLD.status AND t.to_status = NEW.status
  ) THEN
    RAISE EXCEPTION 'transition % -> % is not allowed', OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.status = 'SUBMITTED' THEN
    IF NOT EXISTS (SELECT 1 FROM public.application_program_choices c WHERE c.application_id = NEW.id) THEN
      RAISE EXCEPTION 'an application needs at least one programme choice to be submitted'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT s.status, s.application_opens_on, s.application_closes_on
      INTO v_session_status, v_opens, v_closes
      FROM public.admission_sessions s
      WHERE s.id = NEW.admission_session_id;
    IF v_session_status IS DISTINCT FROM 'open' OR current_date NOT BETWEEN v_opens AND v_closes THEN
      RAISE EXCEPTION 'applications for this session are not open' USING ERRCODE = 'check_violation';
    END IF;
    NEW.submitted_at := now();
  END IF;

  IF NEW.status = 'ENROLLED' THEN
    IF NOT EXISTS (SELECT 1 FROM public.student_enrollments e WHERE e.admission_application_id = NEW.id) THEN
      RAISE EXCEPTION 'an application can be ENROLLED only with a student enrollment record'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER admission_applications_validate BEFORE INSERT OR UPDATE OF status ON admission_applications
  FOR EACH ROW EXECUTE FUNCTION admission_applications_validate();

-- Records every status change, including the initial DRAFT.
CREATE FUNCTION admission_applications_record_history() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.admission_status_history (tenant_id, application_id, from_status, to_status, actor_user_id, reason)
    VALUES (
      NEW.tenant_id,
      NEW.id,
      CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.status END,
      NEW.status,
      erp_private.current_actor_user_id(),
      erp_private.current_change_reason()
    );
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER admission_applications_history AFTER INSERT OR UPDATE OF status ON admission_applications
  FOR EACH ROW EXECUTE FUNCTION admission_applications_record_history();

-- Programme choices can change only while the application is still a draft.
CREATE FUNCTION application_choices_require_draft() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
  v_application_id uuid;
  v_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_application_id := OLD.application_id;
  ELSE
    v_application_id := NEW.application_id;
  END IF;

  SELECT a.status INTO v_status FROM public.admission_applications a WHERE a.id = v_application_id;
  IF v_status IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'programme choices can be changed only while the application is DRAFT'
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER application_choices_draft_only BEFORE INSERT OR DELETE ON application_program_choices
  FOR EACH ROW EXECUTE FUNCTION application_choices_require_draft();

-- ---------------------------------------------------------------------------
-- Enrollment triggers. The enrollment is created from an application that has been confirmed.
-- ---------------------------------------------------------------------------
CREATE FUNCTION student_enrollments_require_confirmed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
  v_status text;
BEGIN
  SELECT a.status INTO v_status FROM public.admission_applications a WHERE a.id = NEW.admission_application_id;
  IF v_status IS DISTINCT FROM 'ADMISSION_CONFIRMED' THEN
    RAISE EXCEPTION 'an enrollment needs an application in ADMISSION_CONFIRMED status'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER student_enrollments_confirmed_only BEFORE INSERT ON student_enrollments
  FOR EACH ROW EXECUTE FUNCTION student_enrollments_require_confirmed();

-- A student must have an enrollment by the time the transaction commits. Deferred so that the
-- student and its enrollment can be inserted in either order inside one transaction.
CREATE FUNCTION students_require_enrollment() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.student_enrollments e WHERE e.student_id = NEW.id) THEN
    RAISE EXCEPTION 'a student record must have an enrollment in the same transaction'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER students_enrollment_at_commit AFTER INSERT ON students
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION students_require_enrollment();

-- ---------------------------------------------------------------------------
-- Student status triggers.
-- ---------------------------------------------------------------------------
CREATE FUNCTION students_validate_status() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'ADMITTED' THEN
      RAISE EXCEPTION 'a new student must start as ADMITTED' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.student_status_transitions t
    WHERE t.from_status = OLD.status AND t.to_status = NEW.status
  ) THEN
    RAISE EXCEPTION 'student transition % -> % is not allowed', OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER students_validate_status BEFORE INSERT OR UPDATE OF status ON students
  FOR EACH ROW EXECUTE FUNCTION students_validate_status();

CREATE FUNCTION students_record_status_history() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.student_status_history (tenant_id, student_id, from_status, to_status, actor_user_id, reason)
    VALUES (
      NEW.tenant_id,
      NEW.id,
      CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.status END,
      NEW.status,
      erp_private.current_actor_user_id(),
      erp_private.current_change_reason()
    );
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER students_status_history AFTER INSERT OR UPDATE OF status ON students
  FOR EACH ROW EXECUTE FUNCTION students_record_status_history();

-- ---------------------------------------------------------------------------
-- Append-only enforcement for history tables.
-- ---------------------------------------------------------------------------
CREATE TRIGGER admission_status_history_no_update_delete BEFORE UPDATE OR DELETE ON admission_status_history
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER admission_status_history_no_truncate BEFORE TRUNCATE ON admission_status_history
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER student_status_history_no_update_delete BEFORE UPDATE OR DELETE ON student_status_history
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER student_status_history_no_truncate BEFORE TRUNCATE ON student_status_history
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER student_profile_history_no_update_delete BEFORE UPDATE OR DELETE ON student_profile_history
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER student_profile_history_no_truncate BEFORE TRUNCATE ON student_profile_history
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

-- ---------------------------------------------------------------------------
-- Row-level security. Every tenant table is forced, and writes require an active tenant.
-- Reference tables (statuses and transitions) are global and read-only for the runtime role.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'identifier_counters', 'admission_sessions', 'admission_offerings', 'applicants',
    'admission_enquiries', 'admission_applications', 'application_program_choices',
    'students', 'student_enrollments'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR ALL USING (tenant_id = erp_private.app_current_tenant_id()) '
      'WITH CHECK (tenant_id = erp_private.app_current_tenant_id() AND erp_private.app_tenant_is_active(tenant_id))',
      t || '_isolation', t);
  END LOOP;

  FOREACH t IN ARRAY ARRAY['admission_status_history', 'student_status_history', 'student_profile_history'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR SELECT USING (tenant_id = erp_private.app_current_tenant_id())',
      t || '_read', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR INSERT WITH CHECK (tenant_id = erp_private.app_current_tenant_id() '
      'AND erp_private.app_tenant_is_active(tenant_id))',
      t || '_write', t);
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- Privileges. Column-level UPDATE keeps identifiers, applicant links and session links immutable
-- for the runtime role. Choices have no UPDATE privilege at all.
-- ---------------------------------------------------------------------------
GRANT SELECT ON admission_statuses, admission_status_transitions, student_statuses, student_status_transitions TO erp_app;

GRANT SELECT, INSERT, UPDATE ON identifier_counters TO erp_app;
GRANT EXECUTE ON FUNCTION erp_private.next_identifier_value(text) TO erp_app;
GRANT EXECUTE ON FUNCTION erp_private.current_actor_user_id() TO erp_app, erp_migrator;
GRANT EXECUTE ON FUNCTION erp_private.current_change_reason() TO erp_app, erp_migrator;

GRANT SELECT, INSERT ON admission_sessions TO erp_app;
GRANT UPDATE (name, status, application_opens_on, application_closes_on) ON admission_sessions TO erp_app;

GRANT SELECT, INSERT ON admission_offerings TO erp_app;
GRANT UPDATE (name, selection_method, seats_total, application_fee_minor, status) ON admission_offerings TO erp_app;

GRANT SELECT, INSERT ON applicants TO erp_app;
GRANT UPDATE (first_name, last_name, mobile, email_verified_at, mobile_verified_at) ON applicants TO erp_app;

GRANT SELECT, INSERT ON admission_enquiries TO erp_app;
GRANT UPDATE (first_name, last_name, email, mobile, source, admission_session_id, offering_id,
  counsellor_membership_id, follow_up_on, status, internal_notes) ON admission_enquiries TO erp_app;

GRANT SELECT, INSERT ON admission_applications TO erp_app;
GRANT UPDATE (status, submitted_at) ON admission_applications TO erp_app;

GRANT SELECT, INSERT, DELETE ON application_program_choices TO erp_app;

GRANT SELECT, INSERT ON admission_status_history TO erp_app;

GRANT SELECT, INSERT ON students TO erp_app;
GRANT UPDATE (first_name, last_name, email, mobile, date_of_birth, status) ON students TO erp_app;

GRANT SELECT, INSERT ON student_enrollments TO erp_app;

GRANT SELECT, INSERT ON student_status_history, student_profile_history TO erp_app;
