import { apiGet } from "../../lib/api";
import { ConsoleShell } from "../../lib/console";
import { requestContext, requireMe } from "../../lib/session";
import { Empty, Paging, StatusBadge, formatDate, pageOffset } from "../../lib/ui";

export const dynamic = "force-dynamic";

interface TenantProfile {
  legalName: string;
}

interface StudentRow {
  id: string;
  student_number: string;
  status: string;
  created_at: string;
}

interface Paged<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export default async function StudentsPage({
  searchParams,
}: {
  searchParams: Promise<{ offset?: string }>;
}) {
  const me = await requireMe();
  const context = await requestContext();
  const query = await searchParams;
  const offset = pageOffset(query.offset);
  const tenant = await apiGet<TenantProfile>("/v1/tenant", context);
  const students = await apiGet<Paged<StudentRow>>(
    `/v1/students?limit=25&offset=${String(offset)}`,
    context,
  );

  return (
    <ConsoleShell
      me={me}
      current="students"
      title="Student records"
      institutionName={tenant.legalName}
    >
      <section className="panel">
        <header className="panel-head">
          <h2>Directory</h2>
          <span className="panel-meta">
            {String(students.total)} records. Personal details are not shown in this view.
          </span>
        </header>
        {students.items.length === 0 ? (
          <Empty title="No student records yet">
            Student records are created only when an admitted applicant is enrolled.
          </Empty>
        ) : (
          <>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Student number</th>
                    <th>Status</th>
                    <th>Record created</th>
                  </tr>
                </thead>
                <tbody>
                  {students.items.map((row) => (
                    <tr key={row.student_number}>
                      <td className="mono">
                        <a className="mini-link" href={`/students/${row.id}`}>
                          {row.student_number}
                        </a>
                      </td>
                      <td>
                        <StatusBadge status={row.status} />
                      </td>
                      <td>{formatDate(row.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Paging
              basePath="/students"
              total={students.total}
              limit={students.limit}
              offset={students.offset}
            />
          </>
        )}
      </section>
    </ConsoleShell>
  );
}
