import "server-only";
import http from "node:http";

/**
 * Server-only client for the ERP API. It runs in the web server, never in the browser.
 *
 * The institution is chosen by the Host header, and the signed-in user by the session cookie.
 * The web server forwards both from the page request. Node's fetch cannot set Host, so this uses
 * node:http. The API base URL comes from the environment and is never taken from the request.
 */

const API_BASE = process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000";

export interface RequestContext {
  /** Host of the page the user opened. Selects the institution. */
  readonly host: string;
  /** Session cookie header, e.g. "erp_session=...". Absent when signed out. */
  readonly cookie?: string | undefined;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly detail?: string,
  ) {
    super(`API responded ${String(status)}`);
  }
}

function call<T>(
  method: "GET" | "POST" | "PUT" | "PATCH",
  path: string,
  context: RequestContext,
  body?: Record<string, unknown>,
): Promise<T> {
  const base = new URL(API_BASE);
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const headers: Record<string, string> = { host: context.host, accept: "application/json" };
  if (context.cookie !== undefined) headers.cookie = context.cookie;
  if (method !== "GET") headers["x-erp-request"] = "1";
  if (payload !== undefined) {
    headers["content-type"] = "application/json";
    headers["content-length"] = String(Buffer.byteLength(payload));
  }

  return new Promise<T>((resolve, reject) => {
    const req = http.request(
      {
        protocol: base.protocol,
        hostname: base.hostname,
        port: base.port,
        path,
        method,
        headers,
        timeout: 8000,
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          text += chunk;
        });
        res.on("end", () => {
          const status = res.statusCode ?? 0;
          if (status < 200 || status >= 300) {
            reject(new ApiError(status, extractMessage(text)));
            return;
          }
          if (text.length === 0) {
            resolve(undefined as T);
            return;
          }
          try {
            resolve(JSON.parse(text) as T);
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
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

function extractMessage(text: string): string | undefined {
  try {
    const parsed = JSON.parse(text) as { message?: unknown };
    return typeof parsed.message === "string" ? parsed.message : undefined;
  } catch {
    return undefined;
  }
}

export function apiGet<T>(path: string, context: RequestContext): Promise<T> {
  return call<T>("GET", path, context);
}

export function apiPost<T>(
  path: string,
  context: RequestContext,
  body?: Record<string, unknown>,
): Promise<T> {
  return call<T>("POST", path, context, body ?? {});
}

export function apiPut<T>(
  path: string,
  context: RequestContext,
  body: Record<string, unknown>,
): Promise<T> {
  return call<T>("PUT", path, context, body);
}

export function apiPatch<T>(
  path: string,
  context: RequestContext,
  body: Record<string, unknown>,
): Promise<T> {
  return call<T>("PATCH", path, context, body);
}
