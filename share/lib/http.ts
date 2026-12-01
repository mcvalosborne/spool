import type { ZodType } from "zod";
import { env } from "./env";
import { safeEqual, sha256Hex } from "./crypto";
import { checkDeviceToken, isDeviceToken } from "./devices";
import { isOwnerToken, OWNER_COOKIE, parseCookies } from "./session";

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

export function fail(status: number, error: string, message?: string, headers: Record<string, string> = {}): Response {
  return json(message ? { error, message } : { error }, status, headers);
}

/** Same body for missing, pending, revoked and expired videos, so callers cannot tell them apart. */
export const notAvailable = () => fail(404, "not_available", "This link is not available.");

/**
 * Owner API auth. Returns a 401 response to send, or null when the bearer token is
 * SPOOL_API_TOKEN or the token of a Mac connected with "Connect to spool.cam".
 */
export async function requireBearer(req: Request): Promise<Response | null> {
  if (await hasValidBearer(req)) return null;
  return fail(401, "unauthorized", "Missing or invalid bearer token.", { "WWW-Authenticate": "Bearer" });
}

/** True when the Authorization header carries SPOOL_API_TOKEN or a connected Mac's or app's token. */
export async function hasValidBearer(req: Request): Promise<boolean> {
  const header = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  const token = match?.[1]?.trim() ?? "";
  if (token && safeEqual(token, env().apiToken)) return true;
  return !!token && isDeviceToken(token) && (await checkDeviceToken(token));
}

export function isOwnerRequest(req: Request): boolean {
  return isOwnerToken(parseCookies(req.headers.get("cookie"))[OWNER_COOKIE]);
}

function requestHost(req: Request): string {
  return (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? new URL(req.url).host).split(",")[0]!.trim();
}

/**
 * The configured PUBLIC_BASE_URL, or null. Links in emails use only this: a request's
 * Host header can be forged, and an email is sent to the owner long after the request.
 */
export function configuredBaseUrl(): string | null {
  return env().publicBaseUrl || null;
}

/** Origin the outside world uses for this server: PUBLIC_BASE_URL, else whatever the request came in on. */
export function baseUrl(req: Request): string {
  const configured = env().publicBaseUrl;
  if (configured) return configured;
  const proto = (req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "")).split(",")[0]!.trim();
  return `${proto}://${requestHost(req)}`;
}

/**
 * CSRF guard for cookie-authenticated, state-changing requests.
 * Browsers send Origin on every POST/PATCH/DELETE; it must name this host.
 */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (origin) {
    let host: string;
    try {
      host = new URL(origin).host;
    } catch {
      return false;
    }
    if (host === requestHost(req)) return true;
    const configured = env().publicBaseUrl;
    return !!configured && new URL(configured).host === host;
  }
  return req.headers.get("sec-fetch-site") === "same-origin";
}

export const crossOrigin = () => fail(403, "bad_origin", "Cross-origin request refused.");

export function clientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]!.trim() || "unknown";
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

/** Salted SHA-256 of the client IP. The raw IP is never stored or logged. */
export function ipHash(req: Request): string {
  const salt = process.env.IP_HASH_SALT || sha256Hex(`ip-salt:${env().sessionSecret}`);
  return sha256Hex(`${salt}:${clientIp(req)}`);
}

type Parsed<T> = { ok: true; data: T } | { ok: false; response: Response };

/** Read a small JSON body and validate it. Works for sendBeacon too (any content type). */
export async function readJson<T>(req: Request, schema: ZodType<T>, maxBytes = 64 * 1024): Promise<Parsed<T>> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > maxBytes) return { ok: false, response: fail(413, "too_large", "Request body is too large.") };
  let text: string;
  try {
    text = await req.text();
  } catch {
    return { ok: false, response: fail(400, "invalid_body", "Could not read the request body.") };
  }
  if (text.length > maxBytes) return { ok: false, response: fail(413, "too_large", "Request body is too large.") };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, response: fail(400, "invalid_json", "Body must be valid JSON.") };
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues.slice(0, 10).map((i) => ({ path: i.path.join("."), message: i.message }));
    return { ok: false, response: json({ error: "invalid_input", issues }, 400) };
  }
  return { ok: true, data: result.data };
}

export type RouteContext<P extends Record<string, string> = { id: string }> = { params: Promise<P> };

/** Wrap a route handler so an unexpected throw becomes a plain JSON 500 with nothing leaked. */
export function route<P extends Record<string, string>>(
  handler: (req: Request, params: P) => Promise<Response>,
): (req: Request, ctx: RouteContext<P>) => Promise<Response> {
  return async (req, ctx) => {
    try {
      return await handler(req, await ctx.params);
    } catch (err) {
      console.error(`[spool] ${req.method} ${new URL(req.url).pathname} failed:`, err instanceof Error ? err.message : err);
      return fail(500, "server_error", "Something went wrong.");
    }
  };
}
