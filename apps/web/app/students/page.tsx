import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { ApiError, apiGet } from "../../lib/api";
import { Nav, Paging, pageOffset } from "../../lib/ui";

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
      <main>
        <Nav current="students" />
        <h1>Students</h1>
        <p>
          Student records are created only by enrolling an admitted applicant, so this list is empty
          until that process runs. Personal details are hidden until staff sign-in and permissions
          exist.
        </p>
        {students.items.length === 0 ? (
          <p>No students have been enrolled yet.</p>
        ) : (
          <>
            <p>{students.total} students</p>
            <table>
              <thead>
                <tr>
                  <th align="left">Student number</th>
                  <th align="left">Status</th>
                  <th align="left">Created</th>
                </tr>
              </thead>
              <tbody>
                {students.items.map((s) => (
                  <tr key={s.student_number}>
                    <td>{s.student_number}</td>
                    <td>{s.status}</td>
                    <td>{s.created_at.slice(0, 10)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Paging
              basePath="/students"
              total={students.total}
              limit={students.limit}
              offset={students.offset}
            />
          </>
        )}
      </main>
    );
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 503;
    if (status === 404) notFound();
    return (
      <main>
        <Nav current="students" />
        <h1>Service unavailable</h1>
        <p>The ERP service could not be reached. Try again shortly.</p>
      </main>
    );
  }
}
