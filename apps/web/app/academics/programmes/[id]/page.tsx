import Link from "next/link";
import { notFound } from "next/navigation";
import { ApiError, apiGet } from "../../../../lib/api";
import {
  addCurriculumItem,
  approveCurriculum,
  createCurriculumVersion,
  moveCurriculum,
  removeCurriculumItem,
} from "../../../../lib/academic-actions";
import { ConsoleShell } from "../../../../lib/console";
import { can, requestContext, requireMe } from "../../../../lib/session";
import { StatusBadge, statusLabel } from "../../../../lib/ui";

export const dynamic = "force-dynamic";

const NOTICES: Record<string, string> = {
  curriculum_created: "New draft version created.",
  item_added: "Course added to the curriculum.",
  item_removed: "Course removed from the curriculum.",
  curriculum_moved: "Curriculum status changed.",
  curriculum_approved: "Curriculum approved. The previous approved version is superseded.",
};

interface TenantProfile {
  legalName: string;
}

interface CurriculumList {
  program: { id: string; code: string; name: string; degree: string; total_credits: number };
  versions: Array<{
    id: string;
    version_number: number;
    status: string;
    approved_at: string | null;
    item_count: number;
    total_credits: number;
  }>;
}

interface CurriculumDetail {
  id: string;
  version_number: number;
  status: string;
  program_code: string;
  total_credits: number;
  items: Array<{
    id: string;
    semester_number: number;
    kind: string;
    code: string;
    title: string;
    credits: number;
  }>;
}

interface Catalog {
  courses: Array<{ id: string; code: string; title: string; credits: number }>;
}

export default async function CurriculumPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ version?: string; notice?: string; error?: string }>;
}) {
  const me = await requireMe();
  const context = await requestContext();
  const { id } = await params;
  const query = await searchParams;
  const tenant = await apiGet<TenantProfile>("/v1/tenant", context);

  let list: CurriculumList;
  try {
    list = await apiGet<CurriculumList>(
      `/v1/academics/programs/${encodeURIComponent(id)}/curricula`,
      context,
    );
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  }
  const catalog = await apiGet<Catalog>("/v1/academics/catalog", context);

  const selectedId = query.version ?? list.versions[0]?.id;
  const detail =
    selectedId === undefined
      ? null
      : await apiGet<CurriculumDetail>(
          `/v1/academics/curricula/${encodeURIComponent(selectedId)}`,
          context,
        );
  const canManage = can(me, "academic.structure_manage");
  const canApprove = can(me, "academic.curriculum_approve");
  const notice = query.notice === undefined ? undefined : NOTICES[query.notice];
  const back = `/academics/programmes/${id}`;
  const draft = detail?.status === "draft";

  return (
    <ConsoleShell
      me={me}
      current="academics"
      title={`${list.program.code} curriculum`}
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
          <h2>{list.program.name}</h2>
          <Link className="mini-link" href="/academics">
            Back to academics
          </Link>
        </header>
        <p className="panel-text">
          {statusLabel(list.program.degree)} · {list.program.total_credits} credits required
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Version</th>
                <th>Status</th>
                <th>Courses</th>
                <th>Credits</th>
                <th>Approved</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.versions.map((row) => (
                <tr key={row.id}>
                  <td>{row.version_number}</td>
                  <td>
                    <StatusBadge status={row.status} />
                  </td>
                  <td>{row.item_count}</td>
                  <td>{row.total_credits}</td>
                  <td>{row.approved_at === null ? "-" : row.approved_at.slice(0, 10)}</td>
                  <td>
                    <Link className="mini-link" href={`${back}?version=${row.id}`}>
                      Open
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {canManage ? (
          <form action={createCurriculumVersion} className="submit-row">
            <input type="hidden" name="return_to" value={back} />
            <input type="hidden" name="program_id" value={id} />
            <button type="submit" className="button button-primary">
              New draft version
            </button>
          </form>
        ) : null}
      </section>

      {detail === null ? null : (
        <section className="panel">
          <header className="panel-head">
            <h2>Version {detail.version_number}</h2>
            <StatusBadge status={detail.status} />
          </header>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Semester</th>
                  <th>Course</th>
                  <th>Kind</th>
                  <th>Credits</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {detail.items.map((row) => (
                  <tr key={row.id}>
                    <td>{row.semester_number}</td>
                    <td>
                      {row.code} · {row.title}
                    </td>
                    <td>{statusLabel(row.kind)}</td>
                    <td>{row.credits}</td>
                    <td>
                      {canManage && draft ? (
                        <form action={removeCurriculumItem}>
                          <input
                            type="hidden"
                            name="return_to"
                            value={`${back}?version=${detail.id}`}
                          />
                          <input type="hidden" name="version_id" value={detail.id} />
                          <input type="hidden" name="item_id" value={row.id} />
                          <button type="submit" className="button">
                            Remove
                          </button>
                        </form>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="panel-text">Total credits in this version: {detail.total_credits}</p>

          {canManage && draft ? (
            <form action={addCurriculumItem} className="form-grid">
              <input type="hidden" name="return_to" value={`${back}?version=${detail.id}`} />
              <input type="hidden" name="version_id" value={detail.id} />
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
                Semester
                <input name="semester_number" type="number" min={1} max={12} required />
              </label>
              <label>
                Kind
                <select name="kind" defaultValue="core">
                  <option value="core">Core</option>
                  <option value="elective">Elective</option>
                </select>
              </label>
              <div className="form-actions">
                <button type="submit" className="button button-primary">
                  Add course
                </button>
              </div>
            </form>
          ) : null}

          <div className="submit-row">
            {canManage && draft ? (
              <form action={moveCurriculum}>
                <input type="hidden" name="return_to" value={`${back}?version=${detail.id}`} />
                <input type="hidden" name="version_id" value={detail.id} />
                <input type="hidden" name="to" value="submitted" />
                <button type="submit" className="button button-primary">
                  Submit for approval
                </button>
              </form>
            ) : null}
            {canManage && detail.status === "submitted" ? (
              <form action={moveCurriculum}>
                <input type="hidden" name="return_to" value={`${back}?version=${detail.id}`} />
                <input type="hidden" name="version_id" value={detail.id} />
                <input type="hidden" name="to" value="draft" />
                <button type="submit" className="button">
                  Send back to draft
                </button>
              </form>
            ) : null}
            {canApprove && detail.status === "submitted" ? (
              <form action={approveCurriculum}>
                <input type="hidden" name="return_to" value={`${back}?version=${detail.id}`} />
                <input type="hidden" name="version_id" value={detail.id} />
                <input type="hidden" name="reason" value="curriculum approved" />
                <button type="submit" className="button button-primary">
                  Approve curriculum
                </button>
              </form>
            ) : null}
          </div>
        </section>
      )}
    </ConsoleShell>
  );
}
