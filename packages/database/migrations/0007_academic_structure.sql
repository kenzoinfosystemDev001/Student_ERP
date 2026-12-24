-- 0007: academic structure, curriculum and course registration (Prompt 05, first slice).
-- Programmes, courses (subjects), prerequisites, semesters, versioned curricula with an approval
-- workflow, course offerings (sections), student course completions, and course registrations.
-- Every table is tenant isolated with forced RLS and tenant-safe composite foreign keys.
-- Rules the database can hold are enforced here: approved curricula are frozen, the status
-- transitions are fixed, and a registration needs an active student. Capacity, credit limits,
-- prerequisites and the registration window are checked by the API inside a locked transaction.

-- ---------------------------------------------------------------------------
-- Programmes and courses.
-- ---------------------------------------------------------------------------
CREATE TABLE programs (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants (id),
  department_id       uuid NOT NULL,
  code                text NOT NULL,
  name                text NOT NULL,
  degree              text NOT NULL,
  total_credits       integer NOT NULL,
  status              text NOT NULL DEFAULT 'active',
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_programs_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_programs_tenant_code UNIQUE (tenant_id, code),
  CONSTRAINT fk_programs_department FOREIGN KEY (tenant_id, department_id)
    REFERENCES departments (tenant_id, id),
  CONSTRAINT ck_programs_code CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{1,31}$'),
  CONSTRAINT ck_programs_name CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  CONSTRAINT ck_programs_degree CHECK (degree IN ('bachelors', 'masters', 'diploma', 'certificate', 'doctoral')),
  CONSTRAINT ck_programs_credits CHECK (total_credits BETWEEN 1 AND 400),
  CONSTRAINT ck_programs_status CHECK (status IN ('draft', 'active', 'retired'))
);
CREATE TRIGGER programs_set_updated_at BEFORE UPDATE ON programs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE courses (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants (id),
  department_id       uuid NOT NULL,
  code                text NOT NULL,
  title               text NOT NULL,
  credits             integer NOT NULL,
  status              text NOT NULL DEFAULT 'active',
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_courses_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_courses_tenant_code UNIQUE (tenant_id, code),
  CONSTRAINT fk_courses_department FOREIGN KEY (tenant_id, department_id)
    REFERENCES departments (tenant_id, id),
  CONSTRAINT ck_courses_code CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{1,31}$'),
  CONSTRAINT ck_courses_title CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  CONSTRAINT ck_courses_credits CHECK (credits BETWEEN 0 AND 20),
  CONSTRAINT ck_courses_status CHECK (status IN ('draft', 'active', 'retired'))
);
CREATE TRIGGER courses_set_updated_at BEFORE UPDATE ON courses
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE course_prerequisites (
  tenant_id               uuid NOT NULL REFERENCES tenants (id),
  course_id               uuid NOT NULL,
  prerequisite_course_id  uuid NOT NULL,
  created_at              timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, course_id, prerequisite_course_id),
  CONSTRAINT fk_prereq_course FOREIGN KEY (tenant_id, course_id)
    REFERENCES courses (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_prereq_required FOREIGN KEY (tenant_id, prerequisite_course_id)
    REFERENCES courses (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT ck_prereq_not_self CHECK (course_id <> prerequisite_course_id)
);

-- ---------------------------------------------------------------------------
-- Semesters within an academic year, with a registration window and a credit limit.
-- ---------------------------------------------------------------------------
CREATE TABLE semesters (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id               uuid NOT NULL REFERENCES tenants (id),
  academic_year_id        uuid NOT NULL,
  number                  integer NOT NULL,
  name                    text NOT NULL,
  starts_on               date NOT NULL,
  ends_on                 date NOT NULL,
  registration_opens_on   date NOT NULL,
  registration_closes_on  date NOT NULL,
  max_credits             integer NOT NULL DEFAULT 24,
  status                  text NOT NULL DEFAULT 'planned',
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_semesters_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_semesters_year_number UNIQUE (tenant_id, academic_year_id, number),
  CONSTRAINT fk_semesters_year FOREIGN KEY (tenant_id, academic_year_id)
    REFERENCES academic_years (tenant_id, id),
  CONSTRAINT ck_semesters_number CHECK (number BETWEEN 1 AND 12),
  CONSTRAINT ck_semesters_name CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  CONSTRAINT ck_semesters_dates CHECK (
    ends_on > starts_on
    AND registration_closes_on >= registration_opens_on
    AND registration_closes_on <= ends_on),
  CONSTRAINT ck_semesters_max_credits CHECK (max_credits BETWEEN 1 AND 60),
  CONSTRAINT ck_semesters_status CHECK (status IN ('planned', 'open', 'closed'))
);
CREATE TRIGGER semesters_set_updated_at BEFORE UPDATE ON semesters
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- Curriculum versions: one programme can have many versions. Only one is approved at a time.
-- An approved version is frozen: its items cannot change, and its status moves only to superseded.
-- ---------------------------------------------------------------------------
CREATE TABLE curriculum_versions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants (id),
  program_id        uuid NOT NULL,
  version_number    integer NOT NULL,
  status            text NOT NULL DEFAULT 'draft',
  approved_by       uuid,
  approved_at       timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_curriculum_versions_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_curriculum_versions_number UNIQUE (tenant_id, program_id, version_number),
  CONSTRAINT fk_curriculum_versions_program FOREIGN KEY (tenant_id, program_id)
    REFERENCES programs (tenant_id, id),
  CONSTRAINT ck_curriculum_versions_number CHECK (version_number >= 1),
  CONSTRAINT ck_curriculum_versions_status CHECK (status IN ('draft', 'submitted', 'approved', 'superseded')),
  CONSTRAINT ck_curriculum_versions_approval CHECK (
    (status IN ('approved', 'superseded')) = (approved_at IS NOT NULL))
);
CREATE UNIQUE INDEX uq_curriculum_one_approved ON curriculum_versions (tenant_id, program_id)
  WHERE status = 'approved';
CREATE TRIGGER curriculum_versions_set_updated_at BEFORE UPDATE ON curriculum_versions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE curriculum_items (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id               uuid NOT NULL REFERENCES tenants (id),
  curriculum_version_id   uuid NOT NULL,
  course_id               uuid NOT NULL,
  semester_number         integer NOT NULL,
  kind                    text NOT NULL,
  created_at              timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_curriculum_items_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_curriculum_items_course UNIQUE (tenant_id, curriculum_version_id, course_id),
  CONSTRAINT fk_curriculum_items_version FOREIGN KEY (tenant_id, curriculum_version_id)
    REFERENCES curriculum_versions (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_curriculum_items_course FOREIGN KEY (tenant_id, course_id)
    REFERENCES courses (tenant_id, id),
  CONSTRAINT ck_curriculum_items_semester CHECK (semester_number BETWEEN 1 AND 12),
  CONSTRAINT ck_curriculum_items_kind CHECK (kind IN ('core', 'elective'))
);

-- ---------------------------------------------------------------------------
-- Course offerings (sections) in one semester.
-- ---------------------------------------------------------------------------
CREATE TABLE course_offerings (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id),
  semester_id   uuid NOT NULL,
  course_id     uuid NOT NULL,
  section_code  text NOT NULL,
  capacity      integer NOT NULL,
  status        text NOT NULL DEFAULT 'open',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_course_offerings_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_course_offerings_section UNIQUE (tenant_id, semester_id, course_id, section_code),
  CONSTRAINT fk_course_offerings_semester FOREIGN KEY (tenant_id, semester_id)
    REFERENCES semesters (tenant_id, id),
  CONSTRAINT fk_course_offerings_course FOREIGN KEY (tenant_id, course_id)
    REFERENCES courses (tenant_id, id),
  CONSTRAINT ck_course_offerings_section CHECK (section_code ~ '^[A-Z0-9]{1,8}$'),
  CONSTRAINT ck_course_offerings_capacity CHECK (capacity BETWEEN 0 AND 10000),
  CONSTRAINT ck_course_offerings_status CHECK (status IN ('open', 'closed'))
);
CREATE TRIGGER course_offerings_set_updated_at BEFORE UPDATE ON course_offerings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- Courses a student has completed. Entered by the registrar; used for prerequisite checks.
-- ---------------------------------------------------------------------------
CREATE TABLE student_course_completions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id),
  student_id    uuid NOT NULL,
  course_id     uuid NOT NULL,
  completed_on  date NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_student_course_completions UNIQUE (tenant_id, student_id, course_id),
  CONSTRAINT fk_completions_student FOREIGN KEY (tenant_id, student_id)
    REFERENCES students (tenant_id, id),
  CONSTRAINT fk_completions_course FOREIGN KEY (tenant_id, course_id)
    REFERENCES courses (tenant_id, id)
);

-- ---------------------------------------------------------------------------
-- Course registrations. pending -> approved, pending -> dropped, approved -> dropped.
-- ---------------------------------------------------------------------------
CREATE TABLE course_registrations (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants (id),
  student_id          uuid NOT NULL,
  course_offering_id  uuid NOT NULL,
  credits             integer NOT NULL,
  status              text NOT NULL DEFAULT 'pending',
  requested_by        uuid,
  decided_by          uuid,
  decided_at          timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_course_registrations_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_course_registrations_student FOREIGN KEY (tenant_id, student_id)
    REFERENCES students (tenant_id, id),
  CONSTRAINT fk_course_registrations_offering FOREIGN KEY (tenant_id, course_offering_id)
    REFERENCES course_offerings (tenant_id, id),
  CONSTRAINT ck_course_registrations_credits CHECK (credits BETWEEN 0 AND 20),
  CONSTRAINT ck_course_registrations_status CHECK (status IN ('pending', 'approved', 'dropped')),
  CONSTRAINT ck_course_registrations_decided CHECK (
    (status <> 'approved' OR decided_at IS NOT NULL)
    AND (status <> 'pending' OR decided_at IS NULL))
);
-- A student holds at most one live registration per offering.
CREATE UNIQUE INDEX uq_course_registrations_live ON course_registrations (tenant_id, student_id, course_offering_id)
  WHERE status <> 'dropped';
CREATE TRIGGER course_registrations_set_updated_at BEFORE UPDATE ON course_registrations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE course_registration_history (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants (id),
  course_registration_id uuid NOT NULL,
  from_status           text,
  to_status             text NOT NULL,
  actor_user_id         uuid,
  reason                text,
  occurred_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_registration_history FOREIGN KEY (tenant_id, course_registration_id)
    REFERENCES course_registrations (tenant_id, id)
);

-- ---------------------------------------------------------------------------
-- Rule functions and triggers.
-- ---------------------------------------------------------------------------
CREATE FUNCTION curriculum_versions_validate() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.program_id <> OLD.program_id OR NEW.version_number <> OLD.version_number THEN
    RAISE EXCEPTION 'a curriculum version keeps its programme and number' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    IF OLD.status = 'approved' AND (NEW.approved_at IS DISTINCT FROM OLD.approved_at
       OR NEW.approved_by IS DISTINCT FROM OLD.approved_by) THEN
      RAISE EXCEPTION 'an approved curriculum is frozen' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT (
       (OLD.status = 'draft' AND NEW.status = 'submitted')
    OR (OLD.status = 'submitted' AND NEW.status = 'draft')
    OR (OLD.status = 'submitted' AND NEW.status = 'approved')
    OR (OLD.status = 'approved' AND NEW.status = 'superseded')) THEN
    RAISE EXCEPTION 'curriculum status cannot move from % to %', OLD.status, NEW.status
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER curriculum_versions_status_rules BEFORE UPDATE ON curriculum_versions
  FOR EACH ROW EXECUTE FUNCTION curriculum_versions_validate();

CREATE FUNCTION curriculum_items_require_draft() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_version_id uuid;
  v_status     text;
BEGIN
  v_version_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.curriculum_version_id ELSE NEW.curriculum_version_id END;
  SELECT status INTO v_status FROM curriculum_versions
   WHERE tenant_id = current_setting('app.tenant_id')::uuid AND id = v_version_id;
  IF v_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'curriculum items change only while the version is a draft' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER curriculum_items_draft_only BEFORE INSERT OR UPDATE OR DELETE ON curriculum_items
  FOR EACH ROW EXECUTE FUNCTION curriculum_items_require_draft();

CREATE FUNCTION course_registrations_validate() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_student_status text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' THEN
      RAISE EXCEPTION 'a new registration starts as pending' USING ERRCODE = 'P0001';
    END IF;
    SELECT status INTO v_student_status FROM students
     WHERE tenant_id = NEW.tenant_id AND id = NEW.student_id;
    IF v_student_status IS DISTINCT FROM 'ACTIVE' THEN
      RAISE EXCEPTION 'only an active student can register for courses' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.student_id <> OLD.student_id OR NEW.course_offering_id <> OLD.course_offering_id
     OR NEW.credits <> OLD.credits THEN
    RAISE EXCEPTION 'a registration keeps its student, section and credits' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;
  IF NOT (
       (OLD.status = 'pending' AND NEW.status IN ('approved', 'dropped'))
    OR (OLD.status = 'approved' AND NEW.status = 'dropped')) THEN
    RAISE EXCEPTION 'a registration cannot move from % to %', OLD.status, NEW.status
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER course_registrations_status_rules BEFORE INSERT OR UPDATE ON course_registrations
  FOR EACH ROW EXECUTE FUNCTION course_registrations_validate();

CREATE FUNCTION course_registrations_record_history() RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO course_registration_history
      (tenant_id, course_registration_id, from_status, to_status, actor_user_id, reason)
    VALUES (
      NEW.tenant_id,
      NEW.id,
      CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.status END,
      NEW.status,
      erp_private.current_actor_user_id(),
      erp_private.current_change_reason());
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER course_registrations_history AFTER INSERT OR UPDATE OF status ON course_registrations
  FOR EACH ROW EXECUTE FUNCTION course_registrations_record_history();

CREATE TRIGGER course_registration_history_no_update_delete BEFORE UPDATE OR DELETE ON course_registration_history
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER course_registration_history_no_truncate BEFORE TRUNCATE ON course_registration_history
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

-- ---------------------------------------------------------------------------
-- Row-level security: tenant isolation on every table, as in 0002 and 0006.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'programs', 'courses', 'course_prerequisites', 'semesters', 'curriculum_versions',
    'curriculum_items', 'course_offerings', 'student_course_completions',
    'course_registrations', 'course_registration_history']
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

-- ---------------------------------------------------------------------------
-- Grants. Codes and identities are fixed after creation; only the listed columns change.
-- ---------------------------------------------------------------------------
GRANT SELECT, INSERT ON programs, courses, semesters, curriculum_versions, curriculum_items,
  course_offerings, student_course_completions, course_registrations, course_registration_history,
  course_prerequisites TO erp_app;
GRANT UPDATE (name, degree, total_credits, status) ON programs TO erp_app;
GRANT UPDATE (title, credits, status) ON courses TO erp_app;
GRANT UPDATE (name, starts_on, ends_on, registration_opens_on, registration_closes_on, max_credits, status)
  ON semesters TO erp_app;
GRANT UPDATE (status, approved_by, approved_at) ON curriculum_versions TO erp_app;
GRANT UPDATE (capacity, status) ON course_offerings TO erp_app;
GRANT UPDATE (status, decided_by, decided_at) ON course_registrations TO erp_app;
GRANT DELETE ON curriculum_items, course_prerequisites TO erp_app;
