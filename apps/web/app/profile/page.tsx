import { apiGet } from "../../lib/api";
import { ConsoleShell } from "../../lib/console";
import { requestContext, requireMe } from "../../lib/session";

export const dynamic = "force-dynamic";

interface TenantProfile {
  legalName: string;
}

export default async function ProfilePage() {
  const me = await requireMe();
  const context = await requestContext();
  const tenant = await apiGet<TenantProfile>("/v1/tenant", context);

  return (
    <ConsoleShell me={me} current="profile" title="My profile" institutionName={tenant.legalName}>
      <section className="panel">
        <header className="panel-head">
          <h2>Account</h2>
        </header>
        <dl className="details">
          <div>
            <dt>Name</dt>
            <dd>{me.displayName}</dd>
          </div>
          <div>
            <dt>Email</dt>
            <dd>{me.email}</dd>
          </div>
        </dl>
      </section>
      <section className="panel">
        <header className="panel-head">
          <h2>Permissions</h2>
        </header>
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
