import Link from "next/link";

/** Shared navigation for the institution pages. Links are relative, so the same host is kept. */
export function Nav({ current }: { current: "home" | "admissions" | "students" }) {
  const items: { href: string; label: string; key: typeof current }[] = [
    { href: "/", label: "Overview", key: "home" },
    { href: "/admissions", label: "Admissions", key: "admissions" },
    { href: "/students", label: "Students", key: "students" },
  ];
  return (
    <nav aria-label="Main">
      <ul>
        {items.map((item) => (
          <li key={item.key}>
            {item.key === current ? (
              <strong aria-current="page">{item.label}</strong>
            ) : (
              <Link href={item.href}>{item.label}</Link>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Reads the offset from a query string. Anything that is not a whole number starts at zero. */
export function pageOffset(raw: string | undefined): number {
  if (raw === undefined || !/^\d{1,7}$/.test(raw)) return 0;
  return Number(raw);
}

/** Previous and next links for an offset-paged list. */
export function Paging({
  basePath,
  total,
  limit,
  offset,
}: {
  basePath: string;
  total: number;
  limit: number;
  offset: number;
}) {
  const previous = Math.max(0, offset - limit);
  const next = offset + limit;
  const hasPrevious = offset > 0;
  const hasNext = next < total;
  if (!hasPrevious && !hasNext) return null;
  return (
    <p>
      {hasPrevious ? <Link href={`${basePath}?offset=${String(previous)}`}>Previous</Link> : null}
      {hasPrevious && hasNext ? " · " : null}
      {hasNext ? <Link href={`${basePath}?offset=${String(next)}`}>Next</Link> : null}
    </p>
  );
}
