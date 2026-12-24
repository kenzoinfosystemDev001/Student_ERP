import { notFound } from "next/navigation";
import { ApiError, apiGet } from "../../../lib/api";
import { changeStudentStatus, updateStudent } from "../../../lib/student-actions";
import {
  approveRegistration,
  dropRegistration,
  recordCompletion,
  registerForSection,
} from "../../../lib/academic-actions";
import { ConsoleShell } from "../../../lib/console";
import { can, requestContext, requireMe } from "../../../lib/session";
import { StatusBadge, formatDate, statusLabel } from "../../../lib/ui";

export const dynamic = "force-dynamic";

const NOTICES: Record<string, string> = {
  enrolled: "Student record created and enrolled.",
  profile_updated: "Profile updated. The change is in the history below.",
  status_changed: "Lifecycle status changed.",
  completion_recorded: "Completed course recorded.",
  registration_requested: "Registration requested. It waits for approval.",
  registration_approved: "Registration approved.",
  registration_dropped: "Registration dropped.",
};

interface AcademicCatalog {
  courses: Array<{ id: string; code: string; title: string; credits: number }>;
  semesters: Array<{ id: string; name: string; year_code: string; status: string }>;
  offerings: Array<{
    id: string;
    section_code: string;
    capacity: number;
    registered: number;
    status: string;
    semester_id: string;
    course_code: string;
    title: string;
  }>;
}

interface RegistrationRow {
  id: string;
  status: string;
  credits: number;
  course_code: string;
  title: string;
  section_code: string;
  semester_name: string;
  window_open: boolean;
}

interface RegistrationList {
  registrations: RegistrationRow[];
  history: Array<{
    course_registration_id: string;
    from_status: string | null;
    to_status: string;
    reason: string | null;
    occurred_at: string;
  }>;
}

interface TenantProfile {
  legalName: string;
}

interface StudentDetail {
  id: string;
  student_number: string;
  status: string;
  first_name: string;
  last_name: string;
  email: string | null;
  mobile: string | null;
  date_of_birth: string | null;
  created_at: string;
  enrollment: {
    status: string;
    enrolled_at: string;
    programme_code: string;
    programme_name: string;
    session_code: string;
  } | null;
  next_statuses: string[];
  status_history: Array<{
    from_status: string | null;
    to_status: string;
    reason: string | null;
    occurred_at: string;
  }>;
  profile_history: Array<{
    field_name: string;
    old_value: string | null;
    new_value: string | null;
    reason: string | null;
    occurred_at: string;
  }>;
}

function value(input: string | null | undefined): string {
  return input ?? "";
}

export default async function StudentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string; error?: string }>;
}) {
  const me = await requireMe();
  const context = await requestContext();
  const { id } = await params;
  const query = await searchParams;
  const tenant = await apiGet<TenantProfile>("/v1/tenant", context);

  let student: StudentDetail;
  try {
    student = await apiGet<StudentDetail>(`/v1/students/${encodeURIComponent(id)}`, context);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  }

  const canManage = can(me, "students.manage");
  const canAcademic = can(me, "academic.read");
  const canRegister = can(me, "academic.registration_manage");
  const academic = canAcademic
    ? await apiGet<AcademicCatalog>("/v1/academics/catalog", context)
    : null;
  const registrations = canAcademic
    ? await apiGet<RegistrationList>(
        `/v1/academics/registrations?student_id=${encodeURIComponent(id)}`,
        context,
      )
    : null;
  const openSemesters = new Set(
    (academic?.semesters ?? []).filter((row) => row.status === "open").map((row) => row.id),
  );
  const sectionChoices = (academic?.offerings ?? []).filter(
    (row) =>
      row.status === "open" && openSemesters.has(row.semester_id) && row.registered < row.capacity,
  );
  const semesterLabel = new Map(
    (academic?.semesters ?? []).map((row) => [row.id, `${row.name} (${row.year_code})`]),
  );
  const notice = query.notice === undefined ? undefined : NOTICES[query.notice];

  return (
    <ConsoleShell
      me={me}
      current="students"
      title={`${student.first_name} ${student.last_name}`}
      institutionName={tenant.legalName}
    >
      {notice === undefined ? null : (
        <p className="notice notice-good" role="status">
          {notice}
        </p>
      )}
      {query.error === undefined || query.error === "" ? null : (
        <p className="notice notice-bad" role="alert">
          {query.error}
        </p>
      )}

      <section className="panel">
        <header className="panel-head">
          <h2>Student</h2>
          <StatusBadge status={student.status} />
        </header>
        <dl className="details">
          <div>
            <dt>Student number</dt>
            <dd className="mono">{student.student_number}</dd>
          </div>
          <div>
            <dt>Programme</dt>
            <dd>
              {student.enrollment
                ? `${student.enrollment.programme_name} (${student.enrollment.programme_code})`
                : "-"}
            </dd>
          </div>
          <div>
            <dt>Admission session</dt>
            <dd className="mono">{student.enrollment?.session_code ?? "-"}</dd>
          </div>
          <div>
            <dt>Enrolled</dt>
            <dd>{student.enrollment ? formatDate(student.enrollment.enrolled_at) : "-"}</dd>
          </div>
          <div>
            <dt>Email</dt>
            <dd>{student.email ?? "-"}</dd>
          </div>
          <div>
            <dt>Mobile</dt>
            <dd>{student.mobile ?? "-"}</dd>
          </div>
          <div>
            <dt>Date of birth</dt>
            <dd>{student.date_of_birth ? formatDate(student.date_of_birth) : "-"}</dd>
          </div>
        </dl>
      </section>

      {canManage ? (
        <section className="panel">
          <header className="panel-head">
            <h2>Edit profile</h2>
            <span className="panel-meta">
              Every change is kept in the history, with the reason.
            </span>
          </header>
          <form action={updateStudent} className="form-grid">
            <input type="hidden" name="student_id" value={student.id} />
            <label>
              First name
              <input name="first_name" defaultValue={student.first_name} maxLength={100} />
            </label>
            <label>
              Last name
              <input name="last_name" defaultValue={student.last_name} maxLength={100} />
            </label>
            <label>
              Email
              <input
                name="email"
                type="email"
                defaultValue={value(student.email)}
                maxLength={254}
              />
            </label>
            <label>
              Mobile
              <input name="mobile" defaultValue={value(student.mobile)} maxLength={25} />
            </label>
            <label>
              Date of birth
              <input name="date_of_birth" type="date" defaultValue={value(student.date_of_birth)} />
            </label>
            <label>
              Reason for the change
              <input name="reason" required maxLength={500} />
            </label>
            <div className="form-actions">
              <button type="submit" className="button button-primary">
                Save profile
              </button>
            </div>
          </form>
        </section>
      ) : null}

      {canManage && student.next_statuses.length > 0 ? (
        <section className="panel">
          <header className="panel-head">
            <h2>Lifecycle</h2>
            <span className="panel-meta">Currently {statusLabel(student.status)}.</span>
          </header>
          <form action={changeStudentStatus} className="form-grid">
            <input type="hidden" name="student_id" value={student.id} />
            <label>
              Move to
              <select name="status" defaultValue={student.next_statuses[0]}>
                {student.next_statuses.map((status) => (
                  <option key={status} value={status}>
                    {statusLabel(status)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Reason
              <input name="reason" required maxLength={500} />
            </label>
            <div className="form-actions">
              <button type="submit" className="button button-primary">
                Change status
              </button>
            </div>
          </form>
        </section>
      ) : null}

      <section className="panel">
        <header className="panel-head">
          <h2>Status history</h2>
        </header>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>From</th>
                <th>To</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {student.status_history.map((row, index) => (
                <tr key={`${row.occurred_at}-${String(index)}`}>
                  <td>{formatDate(row.occurred_at)}</td>
                  <td>{row.from_status ? statusLabel(row.from_status) : "-"}</td>
                  <td>{statusLabel(row.to_status)}</td>
                  <td>{row.reason ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <header className="panel-head">
          <h2>Profile changes</h2>
        </header>
        {student.profile_history.length === 0 ? (
          <p className="panel-text">No profile changes yet.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>When</th>
                  <th>Field</th>
                  <th>Before</th>
                  <th>After</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {student.profile_history.map((row, index) => (
                  <tr key={`${row.occurred_at}-${row.field_name}-${String(index)}`}>
                    <td>{formatDate(row.occurred_at)}</td>
                    <td>{statusLabel(row.field_name)}</td>
                    <td>{row.old_value ?? "-"}</td>
                    <td>{row.new_value ?? "-"}</td>
                    <td>{row.reason ?? "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {registrations === null ? null : (
        <section className="panel">
          <header className="panel-head">
            <h2>Course registration</h2>
            <span className="panel-meta">
              Registration needs an active student, an open semester and the window.
            </span>
          </header>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Course</th>
                  <th>Section</th>
                  <th>Semester</th>
                  <th>Credits</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {registrations.registrations.map((row) => (
                  <tr key={row.id}>
                    <td>
                      {row.course_code} · {row.title}
                    </td>
                    <td className="mono">{row.section_code}</td>
                    <td>{row.semester_name}</td>
                    <td>{row.credits}</td>
                    <td>
                      <StatusBadge status={row.status} />
                    </td>
                    <td>
                      {canRegister && row.status === "pending" ? (
                        <form action={approveRegistration} className="inline-form">
                          <input type="hidden" name="return_to" value={`/students/${id}`} />
                          <input type="hidden" name="registration_id" value={row.id} />
                          <input type="hidden" name="reason" value="registration approved" />
                          <button type="submit" className="button button-primary">
                            Approve
                          </button>
                        </form>
                      ) : null}
                      {canRegister && row.status !== "dropped" && row.window_open ? (
                        <form action={dropRegistration} className="inline-form">
                          <input type="hidden" name="return_to" value={`/students/${id}`} />
                          <input type="hidden" name="registration_id" value={row.id} />
                          <input type="hidden" name="reason" value="dropped by registrar" />
                          <button type="submit" className="button">
                            Drop
                          </button>
                        </form>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {canRegister && academic !== null ? (
            <>
              <form action={registerForSection} className="form-grid">
                <input type="hidden" name="return_to" value={`/students/${id}`} />
                <input type="hidden" name="student_id" value={student.id} />
                <label>
                  Section
                  <select name="course_offering_id" required>
                    {sectionChoices.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.course_code} · section {row.section_code} ·{" "}
                        {semesterLabel.get(row.semester_id) ?? ""} · {row.capacity - row.registered}{" "}
                        seats
                      </option>
                    ))}
                  </select>
                </label>
                <div className="form-actions">
                  <button
                    type="submit"
                    className="button button-primary"
                    disabled={sectionChoices.length === 0}
                  >
                    Register
                  </button>
                </div>
              </form>
              <form action={recordCompletion} className="form-grid">
                <input type="hidden" name="return_to" value={`/students/${id}`} />
                <input type="hidden" name="student_id" value={student.id} />
                <label>
                  Completed course
                  <select name="course_id" required>
                    {academic.courses.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.code} · {row.title}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Completed on
                  <input name="completed_on" type="date" required />
                </label>
                <div className="form-actions">
                  <button type="submit" className="button">
                    Record completion
                  </button>
                </div>
              </form>
            </>
          ) : null}
        </section>
      )}
    </ConsoleShell>
  );
}
