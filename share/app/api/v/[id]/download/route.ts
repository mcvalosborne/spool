import { fail, route } from "@/lib/http";
import { serveLocalFile } from "@/lib/serve";
import { fileExtension, storage, videoKey } from "@/lib/storage";
import { requireViewer } from "@/lib/viewer-route";

export const dynamic = "force-dynamic";

export const GET = route<{ id: string }>(async (req, { id }) => {
  const access = await requireViewer(req, id);
  if (access instanceof Response) return access;
  const { video } = access;
  if (!video.allowDownload && !access.isOwner) return fail(403, "download_disabled", "Downloads are turned off for this video.");

  const base = video.title.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").slice(0, 80) || "video";
  const downloadName = `${base}.${fileExtension(video.contentType)}`;
  const key = videoKey(video.id, video.contentType);
  const presigned = await (await storage()).presignDownload(key, {
    expiresSec: 300,
    contentType: video.contentType,
    downloadName,
  });
  if (presigned) {
    return new Response(null, { status: 302, headers: { Location: presigned, "Cache-Control": "no-store" } });
  }
  return serveLocalFile(req, key, { contentType: video.contentType, downloadName });
});
