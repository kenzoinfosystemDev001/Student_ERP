import { notFound } from "next/navigation";
import { ApiError, apiGet } from "../../../../lib/api";
import { saveDetails, submitApplication } from "../../../../lib/application-actions";
import { enrollApplication } from "../../../../lib/student-actions";
import { ConsoleShell } from "../../../../lib/console";
import { can, requestContext, requireMe } from "../../../../lib/session";
import { StatusBadge, formatDate, statusLabel } from "../../../../lib/ui";

export const dynamic = "force-dynamic";

const NOTICES: Record<string, string> = {
  created: "Draft created. Add the details, then submit.",
  details_saved: "Details saved.",
  submitted: "Application submitted.",
};

interface TenantProfile {
  legalName: string;
}

type Row = Record<string, string | null>;

interface ApplicationDetail {
  id: string;
  application_number: string;
  status: string;
  submitted_at: string | null;
  applicant: { first_name: string; last_name: string; email: string; mobile: string | null };
  choices: Array<{ code: string; name: string; preference_rank: number }>;
  personal: Row | null;
  academic: Row[];
  guardian: Row | null;
}

const QUALIFICATIONS = ["class_10", "class_12"] as const;

function text(value: string | null | undefined): string {
  return value ?? "";
}

export default async function ApplicationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string; error?: string }>;
}) {
  const me = await requireMe();
  const context = await requestContext();
  const { id } = await params;
  const query = await searchParams;
  const tenant = await apiGet<TenantProfile>("/v1/tenant", context);

  let application: ApplicationDetail;
  try {
    application = await apiGet<ApplicationDetail>(
      `/v1/admissions/applications/${encodeURIComponent(id)}`,
      context,
    );
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  }

  const canManage = can(me, "admissions.application_manage");
  const editable = canManage && application.status === "DRAFT";
  const personal = application.personal ?? {};
  const guardian = application.guardian ?? {};
  const academicByQualification = new Map(
    application.academic.map((row) => [text(row.qualification), row]),
  );
  const notice = query.notice === undefined ? undefined : NOTICES[query.notice];

  return (
    <ConsoleShell
      me={me}
      current="admissions"
      title={`Application ${application.application_number}`}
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

      <section className="panel">
        <header className="panel-head">
          <h2>Summary</h2>
          <StatusBadge status={application.status} />
        </header>
        <dl className="details">
          <div>
            <dt>Applicant</dt>
            <dd>
              {application.applicant.first_name} {application.applicant.last_name}
            </dd>
          </div>
          <div>
            <dt>Email</dt>
            <dd>{application.applicant.email}</dd>
          </div>
          <div>
            <dt>Mobile</dt>
            <dd>{application.applicant.mobile ?? "-"}</dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>{statusLabel(application.status)}</dd>
          </div>
          <div>
            <dt>Submitted</dt>
            <dd>
              {application.submitted_at === null ? "Not yet" : formatDate(application.submitted_at)}
            </dd>
          </div>
        </dl>
        <div className="panel-text">
          <strong>Programmes, in order:</strong>{" "}
          {application.choices
            .map((choice) => `${String(choice.preference_rank)}. ${choice.name}`)
            .join("  ·  ")}
        </div>
      </section>

      {editable ? (
        <form action={saveDetails} className="panel">
          <input type="hidden" name="application_id" value={application.id} />
          <header className="panel-head">
            <h2>Personal details</h2>
          </header>
          <div className="form-grid">
            <label>
              Date of birth
              <input
                name="date_of_birth"
                type="date"
                required
                defaultValue={text(personal.date_of_birth)}
              />
            </label>
            <label>
              Gender
              <select name="gender" defaultValue={text(personal.gender) || "undisclosed"}>
                <option value="female">Female</option>
                <option value="male">Male</option>
                <option value="other">Other</option>
                <option value="undisclosed">Prefer not to say</option>
              </select>
            </label>
            <label>
              Nationality
              <input name="nationality" required defaultValue={text(personal.nationality)} />
            </label>
            <label>
              Address
              <input name="address_line" required defaultValue={text(personal.address_line)} />
            </label>
            <label>
              City
              <input name="city" required defaultValue={text(personal.city)} />
            </label>
            <label>
              State
              <input name="state" required defaultValue={text(personal.state)} />
            </label>
            <label>
              Postal code
              <input name="postal_code" required defaultValue={text(personal.postal_code)} />
            </label>
          </div>

          <header className="panel-head">
            <h2>Academic qualifications</h2>
            <span className="panel-meta">
              Fill in the ones the applicant holds. Leave the institution blank to skip.
            </span>
          </header>
          <div className="form-grid">
            {QUALIFICATIONS.map((qualification) => {
              const row = academicByQualification.get(qualification) ?? {};
              const label = qualification === "class_10" ? "Class 10" : "Class 12";
              return (
                <div key={qualification} className="qualification-block">
                  <p className="eyebrow">{label}</p>
                  <label>
                    Institution
                    <input
                      name={`${qualification}_institution`}
                      defaultValue={text(row.institution_name)}
                    />
                  </label>
                  <label>
                    Board or university
                    <input
                      name={`${qualification}_board`}
                      defaultValue={text(row.board_or_university)}
                    />
                  </label>
                  <label>
                    Year of passing
                    <input
                      name={`${qualification}_year`}
                      type="number"
                      min={1950}
                      max={2100}
                      defaultValue={text(row.year_of_passing)}
                    />
                  </label>
                  <label>
                    Percentage
                    <input
                      name={`${qualification}_percentage`}
                      type="number"
                      step="0.01"
                      min={0}
                      max={100}
                      defaultValue={text(row.percentage)}
                    />
                  </label>
                </div>
              );
            })}
          </div>

          <header className="panel-head">
            <h2>Guardian</h2>
          </header>
          <div className="form-grid">
            <label>
              Relation
              <select name="relation" defaultValue={text(guardian.relation) || "father"}>
                <option value="father">Father</option>
                <option value="mother">Mother</option>
                <option value="legal_guardian">Legal guardian</option>
                <option value="other">Other</option>
              </select>
            </label>
            <label>
              Full name
              <input name="guardian_name" required defaultValue={text(guardian.full_name)} />
            </label>
            <label>
              Mobile
              <input name="guardian_mobile" required defaultValue={text(guardian.mobile)} />
            </label>
            <label>
              Email
              <input name="guardian_email" type="email" defaultValue={text(guardian.email)} />
            </label>
            <label>
              Occupation
              <input name="guardian_occupation" required defaultValue={text(guardian.occupation)} />
            </label>
            <div className="form-actions">
              <button type="submit" className="button">
                Save details
              </button>
            </div>
          </div>
        </form>
      ) : (
        <section className="panel">
          <header className="panel-head">
            <h2>Details</h2>
            <span className="panel-meta">
              Read only{application.status === "DRAFT" ? "" : ", the application is submitted"}.
            </span>
          </header>
          <dl className="details">
            <div>
              <dt>Date of birth</dt>
              <dd>{personal.date_of_birth ? formatDate(personal.date_of_birth) : "-"}</dd>
            </div>
            <div>
              <dt>Address</dt>
              <dd>
                {[personal.address_line, personal.city, personal.state, personal.postal_code]
                  .filter((part) => part)
                  .join(", ") || "-"}
              </dd>
            </div>
            <div>
              <dt>Guardian</dt>
              <dd>
                {guardian.full_name
                  ? `${guardian.full_name} (${statusLabel(text(guardian.relation))}), ${text(guardian.mobile)}`
                  : "-"}
              </dd>
            </div>
            <div>
              <dt>Academic</dt>
              <dd>
                {application.academic.length === 0
                  ? "-"
                  : application.academic
                      .map(
                        (row) =>
                          `${statusLabel(text(row.qualification))}: ${text(row.institution_name)}`,
                      )
                      .join("; ")}
              </dd>
            </div>
          </dl>
        </section>
      )}

      {application.status === "ADMISSION_CONFIRMED" && can(me, "students.enroll") ? (
        <form action={enrollApplication} className="panel">
          <input type="hidden" name="application_id" value={application.id} />
          <div className="panel-text">
            The admission is confirmed. Enrolling creates the student record and its enrollment.
          </div>
          <div className="form-actions submit-row">
            <button type="submit" className="button button-primary">
              Enroll student
            </button>
          </div>
        </form>
      ) : null}

      {editable ? (
        <form action={submitApplication} className="panel">
          <input type="hidden" name="application_id" value={application.id} />
          <div className="panel-text">
            Submitting locks the application. The programme choices, the details and the session
            window are checked before it is accepted.
          </div>
          <div className="form-actions submit-row">
            <button type="submit" className="button button-primary">
              Submit application
            </button>
          </div>
        </form>
      ) : null}
    </ConsoleShell>
  );
}
