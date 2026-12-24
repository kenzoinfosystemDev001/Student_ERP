import { apiGet } from "../../lib/api";
import { ConsoleShell } from "../../lib/console";
import { requestContext, requireMe } from "../../lib/session";
import { Empty, StatusBadge, statusLabel } from "../../lib/ui";

export const dynamic = "force-dynamic";

interface TenantProfile {
  legalName: string;
  slug: string;
  status: string;
}

interface CampusList {
  campuses: { code: string; name: string; status: string }[];
}

export default async function InstitutionPage() {
  const me = await requireMe();
  const context = await requestContext();
  const tenant = await apiGet<TenantProfile>("/v1/tenant", context);
  const campuses = await apiGet<CampusList>("/v1/campuses", context);

  return (
    <ConsoleShell
      me={me}
      current="institution"
      title="Institution"
      institutionName={tenant.legalName}
    >
      <section className="panel">
        <header className="panel-head">
          <h2>Profile</h2>
        </header>
        <dl className="details">
          <div>
            <dt>Legal name</dt>
            <dd>{tenant.legalName}</dd>
          </div>
          <div>
            <dt>Institution code</dt>
            <dd className="mono">{tenant.slug}</dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>
              <StatusBadge status={tenant.status} />
            </dd>
          </div>
        </dl>
      </section>

      <section className="panel">
        <header className="panel-head">
          <h2>Campuses</h2>
          <span className="panel-meta">{String(campuses.campuses.length)} in total</span>
        </header>
        {campuses.campuses.length === 0 ? (
          <Empty title="No campuses yet" />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Name</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {campuses.campuses.map((campus) => (
                  <tr key={campus.code}>
                    <td className="mono">{campus.code}</td>
                    <td>{campus.name}</td>
                    <td>{statusLabel(campus.status)}</td>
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
