import { apiGet } from "../../../../lib/api";
import { createApplication } from "../../../../lib/application-actions";
import { ConsoleShell } from "../../../../lib/console";
import { can, requestContext, requireMe } from "../../../../lib/session";
import { Empty, statusLabel } from "../../../../lib/ui";

export const dynamic = "force-dynamic";

interface TenantProfile {
  legalName: string;
}

interface SessionRow {
  id: string;
  code: string;
  name: string;
  status: string;
}

interface Paged<T> {
  items: T[];
}

interface EnquiryRow {
  id: string;
  first_name: string;
  last_name: string;
  email: string | null;
  mobile: string | null;
  status: string;
  admission_session_id: string | null;
}

interface OfferingRow {
  id: string;
  code: string;
  name: string;
  campus_code: string;
  status: string;
}

export default async function NewApplicationPage({
  searchParams,
}: {
  searchParams: Promise<{ session?: string; error?: string; enquiry?: string }>;
}) {
  const me = await requireMe();
  const context = await requestContext();
  const query = await searchParams;
  const tenant = await apiGet<TenantProfile>("/v1/tenant", context);
  const sessions = await apiGet<Paged<SessionRow>>(
    "/v1/admissions/sessions?limit=100&offset=0",
    context,
  );
  const enquiry = query.enquiry
    ? await apiGet<EnquiryRow>(
        `/v1/admissions/enquiries/${encodeURIComponent(query.enquiry)}`,
        context,
      ).catch(() => undefined)
    : undefined;
  const selected =
    sessions.items.find(
      (session) => session.id === (query.session ?? enquiry?.admission_session_id ?? undefined),
    ) ??
    sessions.items.find((session) => session.status === "open") ??
    sessions.items[0];
  const offerings =
    selected === undefined
      ? { items: [] as OfferingRow[] }
      : await apiGet<{ items: OfferingRow[] }>(
          `/v1/admissions/offerings?session_id=${encodeURIComponent(selected.id)}`,
          context,
        );
  const canManage = can(me, "admissions.application_manage");

  return (
    <ConsoleShell
      me={me}
      current="application_new"
      title="New application"
      institutionName={tenant.legalName}
    >
      {query.error === undefined || query.error === "" ? null : (
        <p className="notice notice-bad" role="alert">
          {query.error}
        </p>
      )}

      {selected === undefined ? (
        <section className="panel">
          <Empty title="No admission session yet">
            Create an admission session before taking applications.
          </Empty>
        </section>
      ) : (
        <>
          <form method="get" className="inline-form panel-form">
            <label>
              Admission session
              <select name="session" defaultValue={selected.id}>
                {sessions.items.map((session) => (
                  <option key={session.id} value={session.id}>
                    {session.code} · {statusLabel(session.status)}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="button">
              Show programmes
            </button>
          </form>

          {canManage ? (
            <section className="panel">
              <header className="panel-head">
                <h2>Applicant</h2>
                <span className="panel-meta">The applicant is found by email, or added.</span>
              </header>
              <form action={createApplication} className="form-grid">
                <input type="hidden" name="admission_session_id" value={selected.id} />
                {enquiry === undefined ? null : (
                  <input type="hidden" name="enquiry_id" value={enquiry.id} />
                )}
                <label>
                  First name
                  <input
                    name="first_name"
                    required={enquiry === undefined}
                    maxLength={100}
                    defaultValue={enquiry?.first_name ?? ""}
                  />
                </label>
                <label>
                  Last name
                  <input
                    name="last_name"
                    required={enquiry === undefined}
                    maxLength={100}
                    defaultValue={enquiry?.last_name ?? ""}
                  />
                </label>
                <label>
                  Email
                  <input
                    name="email"
                    type="email"
                    required={enquiry === undefined}
                    maxLength={254}
                    defaultValue={enquiry?.email ?? ""}
                  />
                </label>
                <label>
                  Mobile
                  <input name="mobile" maxLength={25} defaultValue={enquiry?.mobile ?? ""} />
                </label>
                <label className="checkbox-row">
                  <input type="checkbox" name="confirm_duplicate" /> Confirm if the mobile number is
                  shared
                </label>
                <fieldset className="offering-picker">
                  <legend>Programmes, in order of preference (choose 1 to 10)</legend>
                  {offerings.items.length === 0 ? (
                    <p className="page-lede">No programmes are set up for this session yet.</p>
                  ) : (
                    offerings.items.map((offering) => (
                      <label key={offering.id} className="checkbox-row">
                        <input type="checkbox" name="offering_ids" value={offering.id} />
                        <span>
                          {offering.name}{" "}
                          <span className="mono">
                            ({offering.code}, {offering.campus_code})
                          </span>
                        </span>
                      </label>
                    ))
                  )}
                </fieldset>
                <div className="form-actions">
                  <button type="submit" className="button button-primary">
                    Create draft application
                  </button>
                </div>
              </form>
            </section>
          ) : (
            <p className="notice notice-bad">
              You can view applications, but creating them needs application management.
            </p>
          )}
        </>
      )}
    </ConsoleShell>
  );
}
