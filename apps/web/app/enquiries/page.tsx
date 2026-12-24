import { apiGet } from "../../lib/api";
import { createEnquiry, updateEnquiry } from "../../lib/enquiry-actions";
import { ConsoleShell } from "../../lib/console";
import { can, requestContext, requireMe } from "../../lib/session";
import { Empty, Paging, StatusBadge, formatDate, pageOffset, statusLabel } from "../../lib/ui";

export const dynamic = "force-dynamic";

const PAGE = 25;
const STATUSES = ["new", "contacted", "interested", "converted", "lost"] as const;
const SOURCES = [
  "website",
  "walk_in",
  "referral",
  "education_fair",
  "social_media",
  "advertisement",
  "counsellor",
  "other",
] as const;

const NOTICES: Record<string, string> = {
  enquiry_created: "Enquiry saved.",
  enquiry_updated: "Enquiry updated.",
};

interface TenantProfile {
  legalName: string;
}

interface EnquiryRow {
  id: string;
  first_name: string;
  last_name: string;
  email: string | null;
  mobile: string | null;
  source: string;
  status: string;
  follow_up_on: string | null;
  admission_session_code: string | null;
  created_at: string;
}

interface Paged<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export default async function EnquiriesPage({
  searchParams,
}: {
  searchParams: Promise<{ offset?: string; status?: string; notice?: string; error?: string }>;
}) {
  const me = await requireMe();
  const context = await requestContext();
  const query = await searchParams;
  const offset = pageOffset(query.offset);
  const filter = STATUSES.find((status) => status === query.status);
  const tenant = await apiGet<TenantProfile>("/v1/tenant", context);
  const filterQuery = filter === undefined ? "" : `&status=${filter}`;
  const enquiries = await apiGet<Paged<EnquiryRow>>(
    `/v1/admissions/enquiries?limit=${String(PAGE)}&offset=${String(offset)}${filterQuery}`,
    context,
  );
  const canManage = can(me, "admissions.enquiry_manage");
  const canStartApplication = can(me, "admissions.application_manage");
  const notice = query.notice === undefined ? undefined : NOTICES[query.notice];

  return (
    <ConsoleShell me={me} current="enquiries" title="Enquiries" institutionName={tenant.legalName}>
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

      <nav className="filter-tabs" aria-label="Filter by status">
        <a
          className="button"
          href="/enquiries"
          aria-current={filter === undefined ? "page" : undefined}
        >
          All
        </a>
        {STATUSES.map((status) => (
          <a
            key={status}
            className="button"
            href={`/enquiries?status=${status}`}
            aria-current={filter === status ? "page" : undefined}
          >
            {statusLabel(status)}
          </a>
        ))}
      </nav>

      {canManage ? (
        <section className="panel">
          <header className="panel-head">
            <h2>Add an enquiry</h2>
            <span className="panel-meta">Online or walk-in. Give an email or a mobile number.</span>
          </header>
          <form action={createEnquiry} className="form-grid">
            <label>
              First name
              <input name="first_name" required maxLength={100} />
            </label>
            <label>
              Last name
              <input name="last_name" required maxLength={100} />
            </label>
            <label>
              Email
              <input name="email" type="email" maxLength={254} />
            </label>
            <label>
              Mobile
              <input name="mobile" maxLength={20} />
            </label>
            <label>
              Source
              <select name="source" defaultValue="walk_in" required>
                {SOURCES.map((source) => (
                  <option key={source} value={source}>
                    {statusLabel(source)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Follow up on
              <input name="follow_up_on" type="date" />
            </label>
            <label>
              Internal notes
              <input name="internal_notes" maxLength={10000} />
            </label>
            <div className="form-actions">
              <button type="submit" className="button button-primary">
                Save enquiry
              </button>
            </div>
          </form>
        </section>
      ) : null}

      <section className="panel">
        <header className="panel-head">
          <h2>Enquiry list</h2>
          <span className="panel-meta">{String(enquiries.total)} enquiries</span>
        </header>
        {enquiries.items.length === 0 ? (
          <Empty title="No enquiries here yet">
            Enquiries from the website and walk-ins appear here as they are recorded.
          </Empty>
        ) : (
          <>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Contact</th>
                    <th>Source</th>
                    <th>Session</th>
                    <th>Received</th>
                    <th>Follow up</th>
                    <th>Status</th>
                    {canManage ? <th>Update</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {enquiries.items.map((row) => (
                    <tr key={row.id}>
                      <td>
                        {row.first_name} {row.last_name}
                        {canStartApplication &&
                        row.status !== "converted" &&
                        row.status !== "lost" ? (
                          <div>
                            <a
                              className="mini-link"
                              href={`/admissions/applications/new?enquiry=${row.id}`}
                            >
                              Start application
                            </a>
                          </div>
                        ) : null}
                      </td>
                      <td>{row.email ?? row.mobile ?? "-"}</td>
                      <td>{statusLabel(row.source)}</td>
                      <td className="mono">{row.admission_session_code ?? "-"}</td>
                      <td>{formatDate(row.created_at)}</td>
                      <td>{row.follow_up_on === null ? "-" : formatDate(row.follow_up_on)}</td>
                      <td>
                        <StatusBadge status={row.status} />
                      </td>
                      {canManage ? (
                        <td>
                          <form action={updateEnquiry} className="inline-form">
                            <input type="hidden" name="enquiry_id" value={row.id} />
                            <label className="visually-hidden" htmlFor={`status-${row.id}`}>
                              Status
                            </label>
                            <select id={`status-${row.id}`} name="status" defaultValue={row.status}>
                              {STATUSES.map((status) => (
                                <option key={status} value={status}>
                                  {statusLabel(status)}
                                </option>
                              ))}
                            </select>
                            <label className="visually-hidden" htmlFor={`follow-${row.id}`}>
                              Follow-up date
                            </label>
                            <input id={`follow-${row.id}`} name="follow_up_on" type="date" />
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
              basePath={`/enquiries${filter === undefined ? "" : `?status=${filter}`}`}
              total={enquiries.total}
              limit={enquiries.limit}
              offset={enquiries.offset}
            />
          </>
        )}
      </section>
    </ConsoleShell>
  );
}
