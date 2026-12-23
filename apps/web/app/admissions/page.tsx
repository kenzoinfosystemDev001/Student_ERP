import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { ApiError, apiGet } from "../../lib/api";
import { Nav, Paging, pageOffset } from "../../lib/ui";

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
      <main>
        <Nav current="admissions" />
        <h1>Admissions</h1>
        <p>
          These figures come from the database for this institution. Creating and changing records
          needs staff sign-in, which is not yet available, so this page is read-only.
        </p>

        <h2>Summary</h2>
        <ul>
          <li>Admission sessions: {total(summary.sessions)}</li>
          <li>Applications: {total(summary.applications)}</li>
          <li>Students: {total(summary.students)}</li>
        </ul>

        <h2>Admission sessions</h2>
        {sessions.items.length === 0 ? (
          <p>No admission sessions have been created yet.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th align="left">Code</th>
                <th align="left">Name</th>
                <th align="left">Academic year</th>
                <th align="left">Applications open</th>
                <th align="left">Closes</th>
                <th align="left">Status</th>
                <th align="left">Programmes</th>
              </tr>
            </thead>
            <tbody>
              {sessions.items.map((s) => (
                <tr key={s.code}>
                  <td>{s.code}</td>
                  <td>{s.name}</td>
                  <td>{s.academic_year}</td>
                  <td>{s.application_opens_on}</td>
                  <td>{s.application_closes_on}</td>
                  <td>{s.status}</td>
                  <td>{s.offerings}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <h2>Applications</h2>
        {applications.items.length === 0 ? (
          <p>No applications have been submitted yet.</p>
        ) : (
          <>
            <table>
              <thead>
                <tr>
                  <th align="left">Application</th>
                  <th align="left">Session</th>
                  <th align="left">Status</th>
                  <th align="left">Submitted</th>
                </tr>
              </thead>
              <tbody>
                {applications.items.map((a) => (
                  <tr key={a.application_number}>
                    <td>{a.application_number}</td>
                    <td>{a.session_code}</td>
                    <td>{a.status}</td>
                    <td>{a.submitted_at ?? "not yet"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Paging
              basePath="/admissions"
              total={applications.total}
              limit={applications.limit}
              offset={applications.offset}
            />
          </>
        )}
        <p>
          Applicant names and contact details are not shown until staff sign-in and permissions
          exist.
        </p>
        <p>
          <Link href="/students">Students</Link>
        </p>
      </main>
    );
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 503;
    if (status === 404) notFound();
    return (
      <main>
        <Nav current="admissions" />
        <h1>Service unavailable</h1>
        <p>The ERP service could not be reached. Try again shortly.</p>
      </main>
    );
  }
}
