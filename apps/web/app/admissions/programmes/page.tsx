import { apiGet } from "../../../lib/api";
import { createProgramme } from "../../../lib/programme-actions";
import { ConsoleShell } from "../../../lib/console";
import { can, requestContext, requireMe } from "../../../lib/session";
import { Empty, StatusBadge, statusLabel } from "../../../lib/ui";

export const dynamic = "force-dynamic";

const NOTICES: Record<string, string> = {
  programme_created: "Programme saved.",
};

const LEVELS = [
  "undergraduate",
  "postgraduate",
  "diploma",
  "certificate",
  "doctoral",
  "professional",
  "vocational",
] as const;
const SELECTION = ["merit", "entrance_exam", "interview", "combined", "manual"] as const;

interface TenantProfile {
  legalName: string;
}

interface SessionRow {
  id: string;
  code: string;
  status: string;
}

interface Paged<T> {
  items: T[];
}

interface OfferingRow {
  id: string;
  session_code: string;
  code: string;
  name: string;
  program_level: string;
  seats_total: number;
  application_fee_minor: string;
  status: string;
  campus_code: string;
  department_code: string;
}

function rupees(minor: string): string {
  return `₹${(Number(minor) / 100).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

export default async function ProgrammesPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string; error?: string }>;
}) {
  const me = await requireMe();
  const context = await requestContext();
  const query = await searchParams;
  const tenant = await apiGet<TenantProfile>("/v1/tenant", context);
  const sessions = await apiGet<Paged<SessionRow>>(
    "/v1/admissions/sessions?limit=100&offset=0",
    context,
  );
  const offerings = await apiGet<Paged<OfferingRow>>("/v1/admissions/offerings", context);
  const canManage = can(me, "admissions.session_manage");
  const notice = query.notice === undefined ? undefined : NOTICES[query.notice];

  return (
    <ConsoleShell
      me={me}
      current="programmes"
      title="Programmes"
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

      {canManage && sessions.items.length > 0 ? (
        <section className="panel">
          <header className="panel-head">
            <h2>Add a programme</h2>
            <span className="panel-meta">Campus and department codes must already exist.</span>
          </header>
          <form action={createProgramme} className="form-grid">
            <label>
              Admission session
              <select name="admission_session_id" required>
                {sessions.items.map((session) => (
                  <option key={session.id} value={session.id}>
                    {session.code} · {statusLabel(session.status)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Programme code
              <input name="code" required maxLength={32} placeholder="BTECH-CSE" />
            </label>
            <label>
              Programme name
              <input name="name" required maxLength={200} />
            </label>
            <label>
              Level
              <select name="program_level" defaultValue="undergraduate">
                {LEVELS.map((level) => (
                  <option key={level} value={level}>
                    {statusLabel(level)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Selection method
              <select name="selection_method" defaultValue="merit">
                {SELECTION.map((method) => (
                  <option key={method} value={method}>
                    {statusLabel(method)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Campus code
              <input name="campus_code" required defaultValue="MAIN" maxLength={32} />
            </label>
            <label>
              Department code
              <input name="department_code" required defaultValue="CSE" maxLength={32} />
            </label>
            <label>
              Seats
              <input
                name="seats_total"
                type="number"
                min={0}
                max={100000}
                required
                defaultValue={60}
              />
            </label>
            <label>
              Application fee (₹)
              <input
                name="application_fee_rupees"
                type="number"
                min={0}
                step="0.01"
                defaultValue={0}
              />
            </label>
            <label>
              Status
              <select name="status" defaultValue="open">
                <option value="open">Open to applicants</option>
                <option value="draft">Draft</option>
              </select>
            </label>
            <div className="form-actions">
              <button type="submit" className="button button-primary">
                Save programme
              </button>
            </div>
          </form>
        </section>
      ) : canManage ? (
        <section className="panel">
          <Empty title="No admission session yet">
            Create an admission session before adding programmes.
          </Empty>
        </section>
      ) : (
        <p className="notice notice-bad">
          Setting up programmes needs session management permission.
        </p>
      )}

      <section className="panel">
        <header className="panel-head">
          <h2>All programmes</h2>
          <span className="panel-meta">{String(offerings.items.length)} programmes</span>
        </header>
        {offerings.items.length === 0 ? (
          <Empty title="No programmes yet">Programmes appear here once they are added.</Empty>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Name</th>
                  <th>Session</th>
                  <th>Campus</th>
                  <th>Level</th>
                  <th className="num">Seats</th>
                  <th className="num">Fee</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {offerings.items.map((row) => (
                  <tr key={row.id}>
                    <td className="mono">{row.code}</td>
                    <td>{row.name}</td>
                    <td className="mono">{row.session_code}</td>
                    <td>
                      {row.campus_code} · {row.department_code}
                    </td>
                    <td>{statusLabel(row.program_level)}</td>
                    <td className="num">{String(row.seats_total)}</td>
                    <td className="num">{rupees(row.application_fee_minor)}</td>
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
    </ConsoleShell>
  );
}
