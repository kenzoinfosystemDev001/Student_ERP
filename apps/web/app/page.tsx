import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { ApiError, apiGet } from "../lib/api";
import { Nav } from "../lib/ui";

interface TenantProfile {
  slug: string;
  legalName: string;
  status: string;
}

interface CampusList {
  campuses: { code: string; name: string; status: string }[];
}

export const dynamic = "force-dynamic";

export default async function Home() {
  const host = (await headers()).get("host") ?? "";

  try {
    const [tenant, campuses] = await Promise.all([
      apiGet<TenantProfile>("/v1/tenant", host),
      apiGet<CampusList>("/v1/campuses", host),
    ]);

    return (
      <main>
        <Nav current="home" />
        <h1>{tenant.legalName}</h1>
        <p>
          Tenant <code>{tenant.slug}</code> · status <strong>{tenant.status}</strong> · host{" "}
          <code>{host}</code>
        </p>
        <h2>Campuses</h2>
        <table>
          <thead>
            <tr>
              <th align="left">Code</th>
              <th align="left">Name</th>
              <th align="left">Status</th>
            </tr>
          </thead>
          <tbody>
            {campuses.campuses.map((c) => (
              <tr key={c.code}>
                <td>{c.code}</td>
                <td>{c.name}</td>
                <td>{c.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </main>
    );
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 503;
    if (status === 404) {
      notFound();
    }
    return (
      <main>
        <h1>Service unavailable</h1>
        <p>The ERP service could not be reached. Try again shortly.</p>
      </main>
    );
  }
}
