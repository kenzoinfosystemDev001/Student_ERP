import Link from "next/link";
import type { ReactNode } from "react";
import { signOut } from "./actions";
import { FontSizeControl } from "./font-size";
import { can, type Me } from "./session";

/**
 * The console frame, laid out like the reference: light sidebar with icons, white top bar with
 * the institution name and text-size control, and a content area. The sidebar shows only the
 * sections this user may open. Sections not built yet are listed as "coming next" and are not links.
 */

export type NavKey =
  | "dashboard"
  | "profile"
  | "admissions"
  | "application_new"
  | "programmes"
  | "enquiries"
  | "academics"
  | "students"
  | "institution";

type IconName =
  "dashboard" | "profile" | "admissions" | "enquiries" | "students" | "institution" | "lock";

interface NavItem {
  key: NavKey;
  label: string;
  href: string;
  icon: IconName;
  visible: (me: Me) => boolean;
}

const SECTIONS: { items: NavItem[] }[] = [
  {
    items: [
      {
        key: "dashboard",
        label: "Dashboard",
        href: "/dashboard",
        icon: "dashboard",
        visible: () => true,
      },
      {
        key: "profile",
        label: "My profile",
        href: "/profile",
        icon: "profile",
        visible: () => true,
      },
      {
        key: "admissions",
        label: "Applications",
        href: "/admissions",
        icon: "admissions",
        visible: (me) =>
          can(me, "admissions.session_read") || can(me, "admissions.application_read"),
      },
      {
        key: "programmes",
        label: "Programmes",
        href: "/admissions/programmes",
        icon: "admissions",
        visible: (me) => can(me, "admissions.session_manage"),
      },
      {
        key: "application_new",
        label: "New application",
        href: "/admissions/applications/new",
        icon: "admissions",
        visible: (me) => can(me, "admissions.application_manage"),
      },
      {
        key: "academics",
        label: "Academics",
        href: "/academics",
        icon: "admissions",
        visible: (me) => can(me, "academic.read"),
      },
      {
        key: "enquiries",
        label: "Enquiries",
        href: "/enquiries",
        icon: "enquiries",
        visible: (me) => can(me, "admissions.enquiry_read"),
      },
      {
        key: "students",
        label: "Students",
        href: "/students",
        icon: "students",
        visible: (me) => can(me, "students.read"),
      },
      {
        key: "institution",
        label: "Institution",
        href: "/institution",
        icon: "institution",
        visible: () => true,
      },
    ],
  },
];

const COMING_NEXT = [
  "Admission form",
  "Interviews",
  "Payments",
  "Reports",
  "QR codes",
  "Courses",
  "System settings",
];

function Icon({ name }: { name: IconName }): ReactNode {
  const paths: Record<IconName, string> = {
    dashboard: "M3 13h8V3H3v10Zm0 8h8v-6H3v6Zm10 0h8V11h-8v10Zm0-18v6h8V3h-8Z",
    profile: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 9a7 7 0 0 1 14 0H5Z",
    admissions: "M6 2h9l5 5v15H6V2Zm8 1.5V8h4.5L14 3.5ZM9 13h7v2H9v-2Zm0 4h7v2H9v-2Z",
    enquiries: "M4 4h16v11H8l-4 4V4Zm3 4h10v2H7V8Zm0 3h7v2H7v-2Z",
    students: "M12 3 2 8l10 5 10-5-10-5Zm-6 9v4c0 1.7 2.7 3 6 3s6-1.3 6-3v-4l-6 3-6-3Z",
    institution: "M3 21h18v-2H3v2Zm2-4h14l-1-9H6l-1 9Zm4-11 2-5 2 5h-4Z",
    lock: "M6 10V8a6 6 0 1 1 12 0v2h1v12H5V10h1Zm2 0h8V8a4 4 0 0 0-8 0v2Z",
  };
  return (
    <svg className="nav-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={paths[name]} fill="currentColor" />
    </svg>
  );
}

function initials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0);
  return (
    parts
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join("") || "?"
  );
}

export function ConsoleShell({
  me,
  current,
  title,
  institutionName,
  children,
}: {
  me: Me;
  current: NavKey;
  title: string;
  institutionName: string;
  children: ReactNode;
}): ReactNode {
  return (
    <div className="console">
      <aside className="sidebar" aria-label="Main navigation">
        <Link href="/dashboard" className="sidebar-brand">
          <span className="brand-mark" aria-hidden="true">
            S
          </span>
          <span className="sidebar-brand-text">Student ERP</span>
        </Link>
        <nav>
          {SECTIONS.map((section, index) => {
            const items = section.items.filter((item) => item.visible(me));
            if (items.length === 0) return null;
            return (
              <div className="sidebar-section" key={String(index)}>
                <ul>
                  {items.map((item) => (
                    <li key={item.key}>
                      <Link
                        href={item.href}
                        className="sidebar-link"
                        aria-current={item.key === current ? "page" : undefined}
                      >
                        <Icon name={item.icon} />
                        {item.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
          <div className="sidebar-section">
            <p className="sidebar-heading">Coming next</p>
            <ul>
              {COMING_NEXT.map((label) => (
                <li key={label}>
                  <span className="sidebar-link sidebar-disabled" aria-disabled="true">
                    <Icon name="lock" />
                    {label}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </nav>
      </aside>

      <div className="console-main">
        <header className="console-top">
          <span className="console-institution">{institutionName}</span>
          <div className="console-top-right">
            <FontSizeControl />
            <div className="console-user">
              <span className="avatar" aria-hidden="true">
                {initials(me.displayName)}
              </span>
              <span className="console-user-name">{me.displayName}</span>
              <form action={signOut}>
                <button type="submit" className="button button-quiet">
                  Sign out
                </button>
              </form>
            </div>
          </div>
        </header>
        <main className="console-content" id="content">
          <h1 className="console-title">{title}</h1>
          {children}
        </main>
        <footer className="console-footer">
          <span>© {String(new Date().getFullYear())} Student ERP. All rights reserved.</span>
          <span>Version 1.0</span>
        </footer>
      </div>
    </div>
  );
}
