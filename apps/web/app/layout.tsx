import type { ReactNode } from "react";

export const metadata = {
  title: "Student ERP",
  description: "Student ERP",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body
        style={{
          fontFamily: "system-ui, sans-serif",
          margin: 0,
          padding: "2rem",
          color: "#1a1a1a",
          background: "#fafafa",
        }}
      >
        {children}
      </body>
    </html>
  );
}
