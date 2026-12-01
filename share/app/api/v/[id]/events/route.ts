import { eventSchema, recordEvent } from "@/lib/analytics";
import { configuredBaseUrl, crossOrigin, ipHash, json, readJson, route, sameOrigin } from "@/lib/http";
import { noticeLater } from "@/lib/notify";
import { requireViewer } from "@/lib/viewer-route";

export const dynamic = "force-dynamic";

/** Vercel's location headers. Anywhere else a viewer could send them, so they're ignored. */
function geoHeader(req: Request, name: string): string | null {
  if (!process.env.VERCEL) return null;
  const raw = req.headers.get(name);
  if (!raw) return null;
  try {
    return decodeURIComponent(raw).slice(0, 80) || null;
  } catch {
    return raw.slice(0, 80);
  }
}

export const POST = route<{ id: string }>(async (req, { id }) => {
  if (!sameOrigin(req)) return crossOrigin();
  const access = await requireViewer(req, id);
  if (access instanceof Response) return access;
  const body = await readJson(req, eventSchema);
  if (!body.ok) return body.response;
  // The owner's own playback is never counted.
  if (access.isOwner) return json({ ok: true, counted: false });

  const city = geoHeader(req, "x-vercel-ip-city");
  const country = geoHeader(req, "x-vercel-ip-country");
  const outcome = await recordEvent(access.video, body.data, {
    ipHash: ipHash(req),
    email: access.email,
    emailVerified: access.emailVerified,
    userAgent: req.headers.get("user-agent"),
    country,
    city,
  });
  if (outcome.result === "recorded") {
    const place = [city, country].filter(Boolean).join(", ") || null;
    for (const kind of outcome.milestones) {
      noticeLater(access.video, kind, body.data.sessionId, { email: access.email, place }, configuredBaseUrl());
    }
  }
  return json({ ok: true, counted: outcome.result === "recorded" });
});
