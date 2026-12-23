import type { ReactNode } from "react";
import "./globals.css";

export const metadata = {
  title: "Student ERP",
  description: "Student ERP",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#content">
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
