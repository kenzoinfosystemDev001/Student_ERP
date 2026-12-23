import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { ApiError, apiGet } from "../../lib/api";
import {
  Empty,
  Header,
  PageHead,
  Paging,
  Stat,
  StatusBadge,
  formatDate,
  pageOffset,
} from "../../lib/ui";

interface Student {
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

export const dynamic = "force-dynamic";

export default async function StudentsPage({
  searchParams,
}: {
  searchParams: Promise<{ offset?: string }>;
}) {
  const host = (await headers()).get("host") ?? "";
  const { offset } = await searchParams;
  const start = pageOffset(offset);

  try {
    const students = await apiGet<Paged<Student>>(`/v1/students?offset=${String(start)}`, host);

    return (
      <>
        <Header current="students" />
        <main id="content" className="shell">
          <PageHead eyebrow="Student information" title="Students">
            Student records are created only when an admitted applicant is enrolled.
          </PageHead>

          <section className="section stats" aria-label="Student figures">
            <Stat label="Student records" value={students.total} />
          </section>

          <section className="section" aria-labelledby="students-heading">
            <div className="section-head">
              <h2 id="students-heading">Directory</h2>
              <p>Personal details appear after staff sign-in.</p>
            </div>
            <div className="panel">
              {students.items.length === 0 ? (
                <Empty title="No students enrolled yet">
                  Students appear here after admitted applicants complete enrollment.
                </Empty>
              ) : (
                <>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th scope="col">Student number</th>
                          <th scope="col">Status</th>
                          <th scope="col">Record created</th>
                        </tr>
                      </thead>
                      <tbody>
                        {students.items.map((s) => (
                          <tr key={s.student_number}>
                            <td className="mono">{s.student_number}</td>
                            <td>
                              <StatusBadge status={s.status} />
                            </td>
                            <td>{formatDate(s.created_at)}</td>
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
            </div>
          </section>
        </main>
      </>
    );
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 503;
    if (status === 404) notFound();
    return (
      <>
        <Header current="students" />
        <main id="content" className="shell">
          <div className="status-page" role="alert">
            <h1>Service unavailable</h1>
            <p>The ERP service could not be reached. Try again shortly.</p>
          </div>
        </main>
      </>
    );
  }
}
