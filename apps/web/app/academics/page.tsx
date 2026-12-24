import Link from "next/link";
import { apiGet } from "../../lib/api";
import {
  addAcademicPrerequisite,
  createAcademicCourse,
  createAcademicOffering,
  createAcademicProgramme,
  createAcademicSemester,
  setSemesterStatus,
} from "../../lib/academic-actions";
import { ConsoleShell } from "../../lib/console";
import { can, requestContext, requireMe } from "../../lib/session";
import { StatusBadge, formatDate, statusLabel } from "../../lib/ui";

export const dynamic = "force-dynamic";

const NOTICES: Record<string, string> = {
  programme_created: "Programme saved.",
  course_created: "Course saved.",
  prerequisite_added: "Prerequisite added.",
  semester_created: "Semester saved.",
  semester_status_changed: "Semester status changed.",
  offering_created: "Section saved.",
};

const DEGREES = ["bachelors", "masters", "diploma", "certificate", "doctoral"] as const;
const SEMESTER_STATUSES = ["planned", "open", "closed"] as const;

interface TenantProfile {
  legalName: string;
}

interface Catalog {
  departments: Array<{ id: string; code: string; name: string }>;
  academic_years: Array<{ id: string; code: string }>;
  programs: Array<{
    id: string;
    code: string;
    name: string;
    degree: string;
    total_credits: number;
    status: string;
    department_code: string;
    approved_version: number | null;
  }>;
  courses: Array<{
    id: string;
    code: string;
    title: string;
    credits: number;
    department_code: string;
    prerequisites: Array<{ id: string; code: string }>;
  }>;
  semesters: Array<{
    id: string;
    number: number;
    name: string;
    starts_on: string;
    ends_on: string;
    registration_opens_on: string;
    registration_closes_on: string;
    max_credits: number;
    status: string;
    year_code: string;
  }>;
  offerings: Array<{
    id: string;
    section_code: string;
    capacity: number;
    status: string;
    semester_id: string;
    course_code: string;
    title: string;
    credits: number;
    registered: number;
  }>;
}

export default async function AcademicsPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string; error?: string }>;
}) {
  const me = await requireMe();
  const context = await requestContext();
  const query = await searchParams;
  const tenant = await apiGet<TenantProfile>("/v1/tenant", context);
  const catalog = await apiGet<Catalog>("/v1/academics/catalog", context);
  const canManage = can(me, "academic.structure_manage");
  const notice = query.notice === undefined ? undefined : NOTICES[query.notice];
  const semesterName = new Map(
    catalog.semesters.map((row) => [row.id, `${row.name} (${row.year_code})`]),
  );

  return (
    <ConsoleShell me={me} current="academics" title="Academics" institutionName={tenant.legalName}>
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
          <h2>Programmes</h2>
          <span className="panel-meta">
            Each programme has curriculum versions. Open one to build it.
          </span>
        </header>
        {canManage ? (
          <form action={createAcademicProgramme} className="form-grid">
            <input type="hidden" name="return_to" value="/academics" />
            <label>
              Department
              <select name="department_id" required>
                {catalog.departments.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.code} · {row.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Code
              <input name="code" required maxLength={32} placeholder="BSC-CS" />
            </label>
            <label>
              Name
              <input name="name" required maxLength={200} />
            </label>
            <label>
              Degree
              <select name="degree" defaultValue="bachelors">
                {DEGREES.map((degree) => (
                  <option key={degree} value={degree}>
                    {statusLabel(degree)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Total credits
              <input name="total_credits" type="number" min={1} max={400} required />
            </label>
            <div className="form-actions">
              <button type="submit" className="button button-primary">
                Add programme
              </button>
            </div>
          </form>
        ) : null}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Code</th>
                <th>Name</th>
                <th>Degree</th>
                <th>Credits</th>
                <th>Approved curriculum</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {catalog.programs.map((row) => (
                <tr key={row.id}>
                  <td className="mono">{row.code}</td>
                  <td>{row.name}</td>
                  <td>{statusLabel(row.degree)}</td>
                  <td>{row.total_credits}</td>
                  <td>
                    {row.approved_version === null
                      ? "None yet"
                      : `Version ${String(row.approved_version)}`}
                  </td>
                  <td>
                    <Link className="mini-link" href={`/academics/programmes/${row.id}`}>
                      Curriculum
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <header className="panel-head">
          <h2>Courses</h2>
          <span className="panel-meta">
            Courses are the subjects a curriculum and a registration use.
          </span>
        </header>
        {canManage ? (
          <form action={createAcademicCourse} className="form-grid">
            <input type="hidden" name="return_to" value="/academics" />
            <label>
              Department
              <select name="department_id" required>
                {catalog.departments.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.code} · {row.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Code
              <input name="code" required maxLength={32} placeholder="CS101" />
            </label>
            <label>
              Title
              <input name="title" required maxLength={200} />
            </label>
            <label>
              Credits
              <input name="credits" type="number" min={0} max={20} required />
            </label>
            <div className="form-actions">
              <button type="submit" className="button button-primary">
                Add course
              </button>
            </div>
          </form>
        ) : null}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Code</th>
                <th>Title</th>
                <th>Credits</th>
                <th>Requires</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {catalog.courses.map((row) => (
                <tr key={row.id}>
                  <td className="mono">{row.code}</td>
                  <td>{row.title}</td>
                  <td>{row.credits}</td>
                  <td>
                    {row.prerequisites.length === 0
                      ? "-"
                      : row.prerequisites.map((p) => p.code).join(", ")}
                  </td>
                  <td>
                    {canManage && catalog.courses.length > 1 ? (
                      <form action={addAcademicPrerequisite} className="inline-form">
                        <input type="hidden" name="return_to" value="/academics" />
                        <input type="hidden" name="course_id" value={row.id} />
                        <select
                          name="prerequisite_course_id"
                          required
                          aria-label={`Prerequisite for ${row.code}`}
                        >
                          <option value="">Add prerequisite</option>
                          {catalog.courses
                            .filter((other) => other.id !== row.id)
                            .map((other) => (
                              <option key={other.id} value={other.id}>
                                {other.code}
                              </option>
                            ))}
                        </select>
                        <button type="submit" className="button">
                          Add
                        </button>
                      </form>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <header className="panel-head">
          <h2>Semesters</h2>
          <span className="panel-meta">
            Registration is open only inside the window and while the semester is open.
          </span>
        </header>
        {canManage ? (
          <form action={createAcademicSemester} className="form-grid">
            <input type="hidden" name="return_to" value="/academics" />
            <label>
              Academic year
              <select name="academic_year_id" required>
                {catalog.academic_years.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.code}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Number
              <input name="number" type="number" min={1} max={12} required />
            </label>
            <label>
              Name
              <input name="name" required maxLength={100} placeholder="Semester 1" />
            </label>
            <label>
              Starts
              <input name="starts_on" type="date" required />
            </label>
            <label>
              Ends
              <input name="ends_on" type="date" required />
            </label>
            <label>
              Registration opens
              <input name="registration_opens_on" type="date" required />
            </label>
            <label>
              Registration closes
              <input name="registration_closes_on" type="date" required />
            </label>
            <label>
              Credit limit
              <input name="max_credits" type="number" min={1} max={60} defaultValue={24} required />
            </label>
            <div className="form-actions">
              <button type="submit" className="button button-primary">
                Add semester
              </button>
            </div>
          </form>
        ) : null}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Semester</th>
                <th>Dates</th>
                <th>Registration window</th>
                <th>Credit limit</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {catalog.semesters.map((row) => (
                <tr key={row.id}>
                  <td>
                    {row.name} · {row.year_code}
                  </td>
                  <td>
                    {formatDate(row.starts_on)} to {formatDate(row.ends_on)}
                  </td>
                  <td>
                    {formatDate(row.registration_opens_on)} to{" "}
                    {formatDate(row.registration_closes_on)}
                  </td>
                  <td>{row.max_credits}</td>
                  <td>
                    {canManage ? (
                      <form action={setSemesterStatus} className="inline-form">
                        <input type="hidden" name="return_to" value="/academics" />
                        <input type="hidden" name="semester_id" value={row.id} />
                        <select
                          name="status"
                          defaultValue={row.status}
                          aria-label={`Status of ${row.name}`}
                        >
                          {SEMESTER_STATUSES.map((status) => (
                            <option key={status} value={status}>
                              {statusLabel(status)}
                            </option>
                          ))}
                        </select>
                        <button type="submit" className="button">
                          Save
                        </button>
                      </form>
                    ) : (
                      <StatusBadge status={row.status} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <header className="panel-head">
          <h2>Sections</h2>
          <span className="panel-meta">
            A section is one course in one semester, with a capacity.
          </span>
        </header>
        {canManage ? (
          <form action={createAcademicOffering} className="form-grid">
            <input type="hidden" name="return_to" value="/academics" />
            <label>
              Semester
              <select name="semester_id" required>
                {catalog.semesters.map((row) => (
                  <option key={row.id} value={row.id}>
                    {semesterName.get(row.id)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Course
              <select name="course_id" required>
                {catalog.courses.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.code} · {row.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Section
              <input name="section_code" required maxLength={8} placeholder="A" />
            </label>
            <label>
              Capacity
              <input name="capacity" type="number" min={0} max={10000} required />
            </label>
            <div className="form-actions">
              <button type="submit" className="button button-primary">
                Add section
              </button>
            </div>
          </form>
        ) : null}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Course</th>
                <th>Section</th>
                <th>Semester</th>
                <th>Seats</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {catalog.offerings.map((row) => (
                <tr key={row.id}>
                  <td>
                    {row.course_code} · {row.title}
                  </td>
                  <td className="mono">{row.section_code}</td>
                  <td>{semesterName.get(row.semester_id) ?? "-"}</td>
                  <td>
                    {row.registered} of {row.capacity}
                  </td>
                  <td>
                    <StatusBadge status={row.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </ConsoleShell>
  );
}
