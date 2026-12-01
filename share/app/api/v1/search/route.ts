import { baseUrl, fail, json, requireBearer, route } from "@/lib/http";
import { searchVideos } from "@/lib/search";
import { listReadyVideos } from "@/lib/videos";

export const dynamic = "force-dynamic";

/** GET /api/v1/search?q=pricing&video=<id>&limit=10 — timestamped passages across transcripts. */
export const GET = route(async (req) => {
  const denied = await requireBearer(req);
  if (denied) return denied;
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  if (!q || q.length > 300) return fail(400, "invalid_query", "Send q, 1 to 300 characters.");
  const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 10));
  const videoId = url.searchParams.get("video") ?? undefined;
  const hits = searchVideos(await listReadyVideos(), q, { base: baseUrl(req), videoId, limit });
  return json({ query: q, hits });
});
