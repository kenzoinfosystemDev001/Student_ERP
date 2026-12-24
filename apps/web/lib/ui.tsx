import Link from "next/link";
import type { ReactNode } from "react";

/* Shared display pieces for the console pages. Presentation only: data comes from the API. */

export type Tone = "blue" | "green" | "amber" | "red" | "teal" | "grey" | "dark";

const GOOD = new Set([
  "ENROLLED",
  "ADMISSION_CONFIRMED",
  "OFFER_ACCEPTED",
  "ELIGIBLE",
  "SELECTED",
  "ACTIVE",
  "open",
]);
const BAD = new Set(["REJECTED", "WITHDRAWN", "EXPIRED", "OFFER_DECLINED", "SUSPENDED", "closed"]);
const WARN = new Set([
  "DRAFT",
  "SUBMITTED",
  "DOCUMENTS_PENDING",
  "UNDER_VERIFICATION",
  "ELIGIBILITY_PENDING",
  "UNDER_REVIEW",
  "OFFER_ISSUED",
  "draft",
]);

/** "ADMISSION_CONFIRMED" becomes "Admission confirmed". */
export function statusLabel(code: string): string {
  const words = code.toLowerCase().split("_").join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function StatusBadge({ status }: { status: string }): ReactNode {
  const tone = GOOD.has(status)
    ? "good"
    : BAD.has(status)
      ? "bad"
      : WARN.has(status)
        ? "warn"
        : "neutral";
  return <span className={`badge badge-${tone}`}>{statusLabel(status)}</span>;
}

export function formatDate(value: string | Date | null): string {
  if (value === null) return "—";
  const date =
    typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? new Date(`${value}T00:00:00`)
      : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export function Stat({
  label,
  value,
  detail,
  tone,
}: {
  label: string;
  value: string;
  detail?: string;
  tone: Tone;
}): ReactNode {
  return (
    <div className={`stat-card stat-${tone}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {detail === undefined ? null : <div className="stat-detail">{detail}</div>}
    </div>
  );
}

/** A tile that says plainly the figure is not connected yet, instead of showing a misleading zero. */
export function PendingStat({ label, tone }: { label: string; tone: Tone }): ReactNode {
  return (
    <div className={`stat-card stat-${tone} stat-pending`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">Not connected</div>
      <div className="stat-detail">Shows once this module is built.</div>
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }): ReactNode {
  return (
    <div className="empty">
      <p className="empty-title">{title}</p>
      {children === undefined ? null : <p className="empty-text">{children}</p>}
    </div>
  );
}

export function pageOffset(raw: string | undefined): number {
  const value = Number(raw ?? "0");
  return Number.isInteger(value) && value >= 0 && value <= 10_000_000 ? value : 0;
}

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
}): ReactNode {
  if (total === 0) return null;
  const first = offset + 1;
  const last = Math.min(offset + limit, total);
  const previous = Math.max(offset - limit, 0);
  const next = offset + limit;
  return (
    <nav className="paging" aria-label="Pagination">
      <span>
        Showing {String(first)}–{String(last)} of {String(total)}
      </span>
      <span className="paging-links">
        {offset > 0 ? (
          <Link href={`${basePath}${basePath.includes("?") ? "&" : "?"}offset=${String(previous)}`}>
            Previous
          </Link>
        ) : (
          <span className="button" aria-disabled="true">
            Previous
          </span>
        )}
        {next < total ? (
          <Link href={`${basePath}${basePath.includes("?") ? "&" : "?"}offset=${String(next)}`}>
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

export function PageHead({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: string;
  children?: ReactNode;
}): ReactNode {
  return (
    <header className="page-head">
      <p className="eyebrow">{eyebrow}</p>
      <h1>{title}</h1>
      {children === undefined ? null : <p className="page-lede">{children}</p>}
    </header>
  );
}
