import { notAvailable, route } from "@/lib/http";
import { serveLocalFile, sniffImageType } from "@/lib/serve";
import { POSTER_CONTENT_TYPE, posterKey, storage } from "@/lib/storage";
import { requireViewer } from "@/lib/viewer-route";

export const dynamic = "force-dynamic";

export const GET = route<{ id: string }>(async (req, { id }) => {
  const access = await requireViewer(req, id);
  if (access instanceof Response) return access;
  if (!access.video.hasPoster) return notAvailable();
  const key = posterKey(access.video.id);
  const presigned = await (await storage()).presignDownload(key, { expiresSec: 600, contentType: POSTER_CONTENT_TYPE });
  if (presigned) {
    return new Response(null, { status: 302, headers: { Location: presigned, "Cache-Control": "no-store" } });
  }
  return serveLocalFile(req, key, { contentType: await sniffImageType(key), cacheControl: "private, max-age=300" });
});
