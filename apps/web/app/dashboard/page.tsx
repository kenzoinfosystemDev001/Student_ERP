import { apiGet } from "../../lib/api";
import { ConsoleShell } from "../../lib/console";
import { requestContext, requireMe, can } from "../../lib/session";
import { Empty, PendingStat, Stat, StatusBadge, formatDate, statusLabel } from "../../lib/ui";

export const dynamic = "force-dynamic";

interface TenantProfile {
  legalName: string;
  slug: string;
}

interface CampusList {
  campuses: { code: string; name: string; status: string }[];
}

interface Summary {
  sessions?: Record<string, number>;
  applications: Record<string, number>;
  students?: Record<string, number>;
}

interface SessionRow {
  code: string;
  name: string;
  status: string;
  application_opens_on: string;
  application_closes_on: string;
}

function total(counts: Record<string, number> | undefined): number {
  return Object.values(counts ?? {}).reduce((sum, value) => sum + value, 0);
}

export default async function DashboardPage() {
  const me = await requireMe();
  const context = await requestContext();
  const tenant = await apiGet<TenantProfile>("/v1/tenant", context);
  const campuses = await apiGet<CampusList>("/v1/campuses", context);
  const summary = can(me, "admissions.application_read")
    ? await apiGet<Summary>("/v1/admissions/summary", context)
    : null;
  const sessions = can(me, "admissions.session_read")
    ? await apiGet<{ items: SessionRow[] }>("/v1/admissions/sessions?limit=5", context)
    : null;

  const applicationCounts = summary?.applications ?? {};
  const applicationBars = Object.entries(applicationCounts).sort((a, b) => b[1] - a[1]);
  const maxBar = Math.max(1, ...applicationBars.map(([, count]) => count));

  return (
    <ConsoleShell me={me} current="dashboard" title="Dashboard" institutionName={tenant.legalName}>
      <div className="stat-grid">
        {summary?.sessions === undefined ? null : (
          <Stat
            label="Admission sessions"
            value={String(total(summary.sessions))}
            detail={`${String(summary.sessions.open ?? 0)} open`}
            tone="blue"
          />
        )}
        {summary === null ? null : (
          <Stat
            label="Applications"
            value={String(total(applicationCounts))}
            detail={`${String(applicationCounts.SUBMITTED ?? 0)} submitted`}
            tone="green"
          />
        )}
        {summary?.students === undefined ? null : (
          <Stat
            label="Student records"
            value={String(total(summary.students))}
            detail="Enrolled students"
            tone="amber"
          />
        )}
        <Stat
          label="Campuses"
          value={String(campuses.campuses.length)}
          detail={tenant.legalName}
          tone="red"
        />
        <PendingStat label="Online users" tone="teal" />
        <PendingStat label="Revenue" tone="grey" />
        <PendingStat label="Storage" tone="dark" />
      </div>

      <div className="dash-grid">
        <section className="panel">
          <header className="panel-head">
            <h2>Applications by status</h2>
          </header>
          {applicationBars.length === 0 || summary === null ? (
            <Empty title="No applications yet">
              {summary === null
                ? "You do not have access to application figures."
                : "Applications appear here once applicants submit them."}
            </Empty>
          ) : (
            <ul className="bar-list">
              {applicationBars.map(([status, count]) => (
                <li key={status}>
                  <span className="bar-label">{statusLabel(status)}</span>
                  <span className="bar-track">
                    <span
                      className="bar-fill"
                      style={{ width: `${String(Math.round((count / maxBar) * 100))}%` }}
                    />
                  </span>
                  <span className="bar-count">{String(count)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel">
          <header className="panel-head">
            <h2>Recent admission sessions</h2>
          </header>
          {sessions === null ? (
            <Empty title="Not available to your role" />
          ) : sessions.items.length === 0 ? (
            <Empty title="No admission sessions yet" />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Name</th>
                    <th>Applications close</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.items.map((row) => (
                    <tr key={row.code}>
                      <td className="mono">{row.code}</td>
                      <td>{row.name}</td>
                      <td>{formatDate(row.application_closes_on)}</td>
                      <td>
                        <StatusBadge status={row.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <section className="panel">
        <header className="panel-head">
          <h2>Your access</h2>
        </header>
        <p className="panel-text">
          Signed in as {me.email}. These permissions decide what you can see and change.
        </p>
        <ul className="chip-list">
          {me.permissions.length === 0 ? <li>No permissions have been granted yet.</li> : null}
          {me.permissions.map((permission) => (
            <li key={permission} className="chip">
              {permission}
            </li>
          ))}
        </ul>
      </section>
    </ConsoleShell>
  );
}
