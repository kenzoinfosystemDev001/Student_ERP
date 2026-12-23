import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { ApiError, apiGet } from "../lib/api";
import { Empty, Header, PageHead, Stat } from "../lib/ui";

interface TenantProfile {
  slug: string;
  legalName: string;
  status: string;
}

interface CampusList {
  campuses: { code: string; name: string; status: string }[];
}

interface Summary {
  sessions: Record<string, number>;
  applications: Record<string, number>;
  students: Record<string, number>;
}

export const dynamic = "force-dynamic";

function total(counts: Record<string, number>): number {
  return Object.values(counts).reduce((sum, n) => sum + n, 0);
}

export default async function Home() {
  const host = (await headers()).get("host") ?? "";

  try {
    const [tenant, campuses, summary] = await Promise.all([
      apiGet<TenantProfile>("/v1/tenant", host),
      apiGet<CampusList>("/v1/campuses", host),
      apiGet<Summary>("/v1/admissions/summary", host),
    ]);

    return (
      <>
        <Header current="home" />
        <main id="content" className="shell">
          <PageHead eyebrow="Institution overview" title={tenant.legalName}>
            Campus, admissions and student records for {tenant.legalName}.
          </PageHead>

          <section className="section stats" aria-label="Key figures">
            <Stat label="Admission sessions" value={total(summary.sessions)} />
            <Stat label="Applications" value={total(summary.applications)} />
            <Stat label="Students" value={total(summary.students)} />
            <Stat label="Campuses" value={campuses.campuses.length} />
          </section>

          <section className="section" aria-labelledby="campuses-heading">
            <div className="section-head">
              <h2 id="campuses-heading">Campuses</h2>
              <p>
                Institution <code>{tenant.slug}</code> · {tenant.status}
              </p>
            </div>
            <div className="panel">
              {campuses.campuses.length === 0 ? (
                <Empty title="No campuses yet">Campuses are added by an administrator.</Empty>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">Code</th>
                        <th scope="col">Name</th>
                        <th scope="col">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {campuses.campuses.map((c) => (
                        <tr key={c.code}>
                          <td className="mono">{c.code}</td>
                          <td>{c.name}</td>
                          <td>{c.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>

          <p className="footer">
            Read-only view. Creating and changing records needs staff sign-in.
          </p>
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
      <Header current="home" />
      <main id="content" className="shell">
        <div className="status-page" role="alert">
          <h1>Service unavailable</h1>
          <p>The ERP service could not be reached. Try again shortly.</p>
        </div>
      </main>
    </>
  );
}
