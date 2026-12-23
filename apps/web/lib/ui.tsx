import Link from "next/link";
import type { ReactNode } from "react";

/* Shared components for the institution pages. Presentation only: data comes from the API. */

export type NavKey = "home" | "admissions" | "students";

const NAV_ITEMS: { href: string; label: string; key: NavKey }[] = [
  { href: "/", label: "Overview", key: "home" },
  { href: "/admissions", label: "Admissions", key: "admissions" },
  { href: "/students", label: "Students", key: "students" },
];

/** Top bar with the product mark and the main navigation. */
export function Header({ current }: { current: NavKey }) {
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link href="/" className="brand">
          <span className="brand-mark" aria-hidden="true">
            S
          </span>
          Student ERP
        </Link>
        <nav className="nav" aria-label="Main">
          {NAV_ITEMS.map((item) =>
            item.key === current ? (
              <span key={item.key} aria-current="page">
                {item.label}
              </span>
            ) : (
              <Link key={item.key} href={item.href}>
                {item.label}
              </Link>
            ),
          )}
        </nav>
      </div>
    </header>
  );
}

/** Title block at the top of a page. */
export function PageHead({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="page-head">
      <p className="eyebrow">{eyebrow}</p>
      <h1>{title}</h1>
      {children === undefined ? null : <p className="lede">{children}</p>}
    </div>
  );
}

/** Turns a status code such as ADMISSION_CONFIRMED into "Admission confirmed". */
export function statusLabel(code: string): string {
  const words = code.toLowerCase().replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const GOOD = new Set([
  "ENROLLED",
  "ADMISSION_CONFIRMED",
  "OFFER_ACCEPTED",
  "ACTIVE",
  "ALUMNI",
  "open",
  "active",
  "GRADUATED",
]);
const BAD = new Set([
  "REJECTED",
  "WITHDRAWN",
  "EXPIRED",
  "OFFER_DECLINED",
  "INELIGIBLE",
  "SUSPENDED",
  "TRANSFERRED",
  "closed",
]);
const WARN = new Set([
  "DRAFT",
  "SUBMITTED",
  "PAYMENT_PENDING",
  "DOCUMENTS_PENDING",
  "UNDER_VERIFICATION",
  "DOCUMENTS_REJECTED",
  "ELIGIBILITY_PENDING",
  "UNDER_REVIEW",
  "WAITLISTED",
  "OFFER_ISSUED",
  "SELECTED",
  "SHORTLISTED",
  "ON_LEAVE",
  "ADMITTED",
  "draft",
  "planned",
  "archived",
]);

/** A coloured status label. The text is always shown, so colour is never the only cue. */
export function StatusBadge({ status }: { status: string }) {
  const tone = GOOD.has(status)
    ? "good"
    : BAD.has(status)
      ? "bad"
      : WARN.has(status)
        ? "warn"
        : "neutral";
  return <span className={`badge badge-${tone}`}>{statusLabel(status)}</span>;
}

/** A summary card with a label, a number and an optional line of detail. */
export function Stat({ label, value, detail }: { label: string; value: number; detail?: string }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value.toLocaleString("en-IN")}</div>
      {detail === undefined ? null : <div className="stat-detail">{detail}</div>}
    </div>
  );
}

/** Empty state shown in place of a table when a list has no rows. */
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children}
    </div>
  );
}

/** Reads the offset from a query string. Anything that is not a whole number starts at zero. */
export function pageOffset(raw: string | undefined): number {
  if (raw === undefined || !/^\d{1,7}$/.test(raw)) return 0;
  return Number(raw);
}

/** Previous and next controls for an offset-paged list, with the visible range. */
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
  const first = total === 0 ? 0 : offset + 1;
  const last = Math.min(offset + limit, total);
  const hasPrevious = offset > 0;
  const hasNext = offset + limit < total;
  return (
    <nav className="paging" aria-label="Pagination">
      <span>
        Showing {first.toLocaleString("en-IN")}–{last.toLocaleString("en-IN")} of{" "}
        {total.toLocaleString("en-IN")}
      </span>
      <span className="pager">
        {hasPrevious ? (
          <Link
            className="button"
            href={`${basePath}?offset=${String(Math.max(0, offset - limit))}`}
          >
            Previous
          </Link>
        ) : (
          <span className="button" aria-disabled="true">
            Previous
          </span>
        )}
        {hasNext ? (
          <Link className="button" href={`${basePath}?offset=${String(offset + limit)}`}>
            Next
          </Link>
        ) : (
          <span className="button" aria-disabled="true">
            Next
          </span>
        )}
      </span>
    </nav>
  );
}

/** Formats an ISO date (or timestamp) as a short, readable date. */
export function formatDate(value: string | null): string {
  if (value === null) return "—";
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}
