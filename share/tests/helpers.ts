import { expect } from "vitest";
import { POST as createRoute } from "@/app/api/v1/videos/route";
import { PATCH as patchRoute } from "@/app/api/v1/videos/[id]/route";
import { PUT as blobRoute } from "@/app/api/v1/videos/[id]/blob/route";
import { POST as completeRoute } from "@/app/api/v1/videos/[id]/complete/route";

export const BASE = "http://spool.test";
export const TOKEN = () => process.env.SPOOL_API_TOKEN!;

export interface ReqOptions {
  bearer?: string | false;
  cookie?: string;
  origin?: string | false;
  ip?: string;
  headers?: Record<string, string>;
  json?: unknown;
  body?: BodyInit;
}

/** Build a Request the way a browser (Origin set) or the Mac app (bearer set) would. */
export function req(method: string, path: string, o: ReqOptions = {}): Request {
  const headers = new Headers(o.headers);
  if (o.bearer) headers.set("authorization", `Bearer ${o.bearer}`);
  if (o.cookie) headers.set("cookie", o.cookie);
  if (o.origin !== false && method !== "GET") headers.set("origin", o.origin ?? BASE);
  if (o.ip) headers.set("x-forwarded-for", o.ip);
  let body = o.body;
  if (o.json !== undefined) {
    body = JSON.stringify(o.json);
    headers.set("content-type", "application/json");
  }
  return new Request(`${BASE}${path}`, { method, headers, body });
}

export const ctx = <P extends Record<string, string>>(params: P) => ({ params: Promise.resolve(params) });

/** "name=value" pairs from Set-Cookie, ready to send back as a Cookie header. */
export function cookieFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}

export function fakeMp4(bytes: number): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(bytes);
  for (let i = 0; i < bytes; i++) data[i] = i % 251;
  return data;
}

export interface TestVideo {
  id: string;
  shareUrl: string;
  bytes: Uint8Array<ArrayBuffer>;
}

/** Drive the real owner API: create, upload the blob, complete, then apply optional link settings. */
export async function readyVideo(
  options: { durationSec?: number; bytes?: number; title?: string; patch?: Record<string, unknown> } = {},
): Promise<TestVideo> {
  const bytes = fakeMp4(options.bytes ?? 1000);
  const created = await createRoute(
    req("POST", "/api/v1/videos", {
      bearer: TOKEN(),
      json: {
        title: options.title ?? "Test video",
        durationSec: options.durationSec ?? 100,
        width: 1920,
        height: 1080,
        sizeBytes: bytes.byteLength,
        contentType: "video/mp4",
        hasPoster: false,
      },
    }),
    ctx({}),
  );
  expect(created.status).toBe(201);
  const { id, shareUrl } = (await created.json()) as { id: string; shareUrl: string };

  const put = await blobRoute(
    req("PUT", `/api/v1/videos/${id}/blob`, { bearer: TOKEN(), body: bytes, headers: { "content-type": "video/mp4" } }),
    ctx({ id }),
  );
  expect(put.status).toBe(200);
  const done = await completeRoute(req("POST", `/api/v1/videos/${id}/complete`, { bearer: TOKEN() }), ctx({ id }));
  expect(done.status).toBe(200);

  if (options.patch) {
    const patched = await patchRoute(
      req("PATCH", `/api/v1/videos/${id}`, { bearer: TOKEN(), json: options.patch }),
      ctx({ id }),
    );
    expect(patched.status).toBe(200);
  }
  return { id, shareUrl, bytes };
}
