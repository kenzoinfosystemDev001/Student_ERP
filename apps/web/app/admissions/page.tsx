import { apiGet, type RequestContext } from "../../lib/api";
import { changeApplicationStatus, createSession } from "../../lib/actions";
import { ConsoleShell } from "../../lib/console";
import { can, requestContext, requireMe } from "../../lib/session";
import { Empty, Paging, StatusBadge, formatDate, pageOffset, statusLabel } from "../../lib/ui";

export const dynamic = "force-dynamic";

const PAGE = 25;

interface TenantProfile {
  legalName: string;
}

interface SessionRow {
  code: string;
  name: string;
  status: string;
  academic_year: string;
  application_opens_on: string;
  application_closes_on: string;
  offerings: string;
}

interface ApplicationRow {
  id: string;
  application_number: string;
  status: string;
  session_code: string;
  submitted_at: string | null;
}

interface Paged<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

interface StatusRow {
  code: string;
  is_terminal: boolean;
}

const NOTICES: Record<string, string> = {
  session_created: "The admission session was created as a draft.",
  status_changed: "The application status was changed and recorded.",
};

async function loadSessions(context: RequestContext): Promise<Paged<SessionRow>> {
  return apiGet<Paged<SessionRow>>("/v1/admissions/sessions?limit=100", context);
}

export default async function AdmissionsPage({
  searchParams,
}: {
  searchParams: Promise<{ offset?: string; notice?: string; error?: string }>;
}) {
  const me = await requireMe();
  const context = await requestContext();
  const query = await searchParams;
  const tenant = await apiGet<TenantProfile>("/v1/tenant", context);
  const offset = pageOffset(query.offset);

  const canReadSessions = can(me, "admissions.session_read");
  const canReadApplications = can(me, "admissions.application_read");
  const canManageSessions = can(me, "admissions.session_manage");
  const canReview = can(me, "admissions.application_review");

  const sessions = canReadSessions ? await loadSessions(context) : null;
  const applications = canReadApplications
    ? await apiGet<Paged<ApplicationRow>>(
        `/v1/admissions/applications?limit=${String(PAGE)}&offset=${String(offset)}`,
        context,
      )
    : null;
  const statuses = canReview
    ? await apiGet<{ items: StatusRow[] }>("/v1/admissions/statuses", context)
    : null;

  const notice = query.notice === undefined ? undefined : NOTICES[query.notice];

  return (
    <ConsoleShell
      me={me}
      current="admissions"
      title="Admissions"
      institutionName={tenant.legalName}
    >
      {notice === undefined ? null : (
        <p className="notice notice-good" role="status">
          {notice}
        </p>
      )}
      {query.error === undefined ? null : (
        <p className="notice notice-bad" role="alert">
          {query.error}
        </p>
      )}

      {canManageSessions ? (
        <section className="panel">
          <header className="panel-head">
            <h2>Create an admission session</h2>
          </header>
          <form action={createSession} className="form-grid">
            <label>
              Academic year code
              <input
                name="academic_year_code"
                defaultValue="2026-27"
                required
                pattern="[0-9]{4}-[0-9]{2}"
              />
            </label>
            <label>
              Session code
              <input
                name="code"
                required
                placeholder="UG-2027"
                pattern="[A-Za-z0-9][A-Za-z0-9_-]{1,31}"
              />
            </label>
            <label>
              Name
              <input name="name" required maxLength={200} placeholder="Undergraduate 2027-28" />
            </label>
            <label>
              Currency
              <input
                name="currency"
                defaultValue="INR"
                required
                pattern="[A-Za-z]{3}"
                maxLength={3}
              />
            </label>
            <label>
              Applications open
              <input name="application_opens_on" type="date" required />
            </label>
            <label>
              Applications close
              <input name="application_closes_on" type="date" required />
            </label>
            <div className="form-actions">
              <button type="submit" className="button button-primary">
                Create draft session
              </button>
            </div>
          </form>
        </section>
      ) : null}

      <section className="panel">
        <header className="panel-head">
          <h2>Admission sessions</h2>
          {sessions === null ? null : (
            <span className="panel-meta">{String(sessions.total)} in total</span>
          )}
        </header>
        {sessions === null ? (
          <Empty title="Not available to your role" />
        ) : sessions.items.length === 0 ? (
          <Empty title="No admission sessions yet">Create the first session above.</Empty>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Name</th>
                  <th>Academic year</th>
                  <th>Applications open</th>
                  <th>Closes</th>
                  <th>Status</th>
                  <th>Programmes</th>
                </tr>
              </thead>
              <tbody>
                {sessions.items.map((row) => (
                  <tr key={row.code}>
                    <td className="mono">{row.code}</td>
                    <td>{row.name}</td>
                    <td>{row.academic_year}</td>
                    <td>{formatDate(row.application_opens_on)}</td>
                    <td>{formatDate(row.application_closes_on)}</td>
                    <td>
                      <StatusBadge status={row.status} />
                    </td>
                    <td className="num">{row.offerings}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <header className="panel-head">
          <h2>Applications</h2>
          <span className="panel-meta">
            Applicant names and contact details are not shown in this view.
          </span>
        </header>
        {applications === null ? (
          <Empty title="Not available to your role" />
        ) : applications.items.length === 0 ? (
          <Empty title="No applications yet">
            Applications appear here once applicants submit them.
          </Empty>
        ) : (
          <>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Application</th>
                    <th>Session</th>
                    <th>Status</th>
                    <th>Submitted</th>
                    {canReview ? <th>Change status</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {applications.items.map((row) => (
                    <tr key={row.id}>
                      <td className="mono">{row.application_number}</td>
                      <td>{row.session_code}</td>
                      <td>
                        <StatusBadge status={row.status} />
                      </td>
                      <td>{formatDate(row.submitted_at)}</td>
                      {canReview ? (
                        <td>
                          <form action={changeApplicationStatus} className="inline-form">
                            <input type="hidden" name="application_id" value={row.id} />
                            <label className="visually-hidden" htmlFor={`status-${row.id}`}>
                              New status for {row.application_number}
                            </label>
                            <select id={`status-${row.id}`} name="status" defaultValue={row.status}>
                              {(statuses?.items ?? []).map((option) => (
                                <option key={option.code} value={option.code}>
                                  {statusLabel(option.code)}
                                </option>
                              ))}
                            </select>
                            <input
                              name="reason"
                              placeholder="Reason"
                              maxLength={500}
                              aria-label="Reason"
                            />
                            <button type="submit" className="button">
                              Save
                            </button>
                          </form>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Paging
              basePath="/admissions"
              total={applications.total}
              limit={applications.limit}
              offset={applications.offset}
            />
          </>
        )}
      </section>
    </ConsoleShell>
  );
}
