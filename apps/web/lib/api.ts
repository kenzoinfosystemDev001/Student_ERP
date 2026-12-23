import "server-only";
import http from "node:http";

/**
 * Server-only client for the ERP API. It runs in the web server, never in the browser.
 *
 * The tenant is selected by the Host header, so the web server forwards the Host of the page the
 * user opened. Node's fetch cannot set Host, so this uses node:http. The API base URL comes from
 * the environment and is never taken from the request.
 */

const API_BASE = process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000";

export class ApiError extends Error {
  constructor(readonly status: number) {
    super(`API responded ${String(status)}`);
  }
}

export function apiGet<T>(path: string, tenantHost: string): Promise<T> {
  const base = new URL(API_BASE);
  return new Promise<T>((resolve, reject) => {
    const req = http.request(
      {
        protocol: base.protocol,
        hostname: base.hostname,
        port: base.port,
        path,
        method: "GET",
        headers: { host: tenantHost, accept: "application/json" },
        timeout: 5000,
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          body += chunk;
        });
        res.on("end", () => {
          const status = res.statusCode ?? 0;
          if (status < 200 || status >= 300) {
            reject(new ApiError(status));
            return;
          }
          try {
            resolve(JSON.parse(body) as T);
          } catch {
            reject(new ApiError(502));
          }
        });
      },
    );
    req.on("timeout", () => {
      req.destroy(new ApiError(504));
    });
    req.on("error", reject);
    req.end();
  });
}
