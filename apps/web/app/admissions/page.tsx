import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { ApiError, apiGet } from "../../lib/api";
import {
  Empty,
  Header,
  PageHead,
  Paging,
  Stat,
  StatusBadge,
  formatDate,
  pageOffset,
} from "../../lib/ui";

interface Summary {
  sessions: Record<string, number>;
  applications: Record<string, number>;
  students: Record<string, number>;
}

interface Session {
  code: string;
  name: string;
  status: string;
  currency: string;
  academic_year: string;
  application_opens_on: string;
  application_closes_on: string;
  offerings: string;
}

interface Application {
  application_number: string;
  status: string;
  session_code: string;
  submitted_at: string | null;
  created_at: string;
}

interface Paged<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export const dynamic = "force-dynamic";

function total(counts: Record<string, number>): number {
  return Object.values(counts).reduce((sum, n) => sum + n, 0);
}

export default async function AdmissionsPage({
  searchParams,
}: {
  searchParams: Promise<{ offset?: string }>;
}) {
  const host = (await headers()).get("host") ?? "";
  const { offset } = await searchParams;
  const start = pageOffset(offset);

  try {
    const [summary, sessions, applications] = await Promise.all([
      apiGet<Summary>("/v1/admissions/summary", host),
      apiGet<Paged<Session>>("/v1/admissions/sessions", host),
      apiGet<Paged<Application>>(`/v1/admissions/applications?offset=${String(start)}`, host),
    ]);

    return (
      <>
        <Header current="admissions" />
        <main id="content" className="shell">
          <PageHead eyebrow="Admissions" title="Admissions overview">
            Sessions, applications and outcomes for this institution, read directly from the
            database.
          </PageHead>

          <section className="section stats" aria-label="Admissions figures">
            <Stat
              label="Admission sessions"
              value={total(summary.sessions)}
              detail={`${String(summary.sessions.open ?? 0)} open for applications`}
            />
            <Stat
              label="Applications"
              value={total(summary.applications)}
              detail={`${String(summary.applications.SUBMITTED ?? 0)} awaiting processing`}
            />
            <Stat label="Enrolled students" value={summary.applications.ENROLLED ?? 0} />
          </section>

          <section className="section" aria-labelledby="sessions-heading">
            <div className="section-head">
              <h2 id="sessions-heading">Admission sessions</h2>
              <p>{sessions.total.toLocaleString("en-IN")} in total</p>
            </div>
            <div className="panel">
              {sessions.items.length === 0 ? (
                <Empty title="No admission sessions yet">
                  A session is created by an administrator once staff sign-in is available.
                </Empty>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">Code</th>
                        <th scope="col">Name</th>
                        <th scope="col">Academic year</th>
                        <th scope="col">Applications open</th>
                        <th scope="col">Closes</th>
                        <th scope="col">Status</th>
                        <th scope="col" className="num">
                          Programmes
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {sessions.items.map((s) => (
                        <tr key={s.code}>
                          <td className="mono">{s.code}</td>
                          <td>{s.name}</td>
                          <td>{s.academic_year}</td>
                          <td>{formatDate(s.application_opens_on)}</td>
                          <td>{formatDate(s.application_closes_on)}</td>
                          <td>
                            <StatusBadge status={s.status} />
                          </td>
                          <td className="num">{s.offerings}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>

          <section className="section" aria-labelledby="applications-heading">
            <div className="section-head">
              <h2 id="applications-heading">Applications</h2>
              <p>Applicant names and contact details appear after staff sign-in.</p>
            </div>
            <div className="panel">
              {applications.items.length === 0 ? (
                <Empty title="No applications yet">
                  Applications appear here once applicants submit them.
                </Empty>
              ) : (
                <>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th scope="col">Application</th>
                          <th scope="col">Session</th>
                          <th scope="col">Status</th>
                          <th scope="col">Submitted</th>
                        </tr>
                      </thead>
                      <tbody>
                        {applications.items.map((a) => (
                          <tr key={a.application_number}>
                            <td className="mono">{a.application_number}</td>
                            <td>{a.session_code}</td>
                            <td>
                              <StatusBadge status={a.status} />
                            </td>
                            <td>
                              {a.submitted_at === null
                                ? "Not submitted"
                                : formatDate(a.submitted_at)}
                            </td>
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
            </div>
          </section>
        </main>
      </>
    );
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 503;
    if (status === 404) notFound();
    return <ServiceUnavailable />;
  }
}

function ServiceUnavailable() {
  return (
    <>
      <Header current="admissions" />
      <main id="content" className="shell">
        <div className="status-page" role="alert">
          <h1>Service unavailable</h1>
          <p>The ERP service could not be reached. Try again shortly.</p>
        </div>
      </main>
    </>
  );
}
