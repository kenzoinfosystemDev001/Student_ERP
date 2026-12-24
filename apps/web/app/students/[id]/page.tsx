import { notFound } from "next/navigation";
import { ApiError, apiGet } from "../../../lib/api";
import { changeStudentStatus, updateStudent } from "../../../lib/student-actions";
import { ConsoleShell } from "../../../lib/console";
import { can, requestContext, requireMe } from "../../../lib/session";
import { StatusBadge, formatDate, statusLabel } from "../../../lib/ui";

export const dynamic = "force-dynamic";

const NOTICES: Record<string, string> = {
  enrolled: "Student record created and enrolled.",
  profile_updated: "Profile updated. The change is in the history below.",
  status_changed: "Lifecycle status changed.",
};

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
    </ConsoleShell>
  );
}
