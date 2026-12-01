import { baseUrl, fail, json, requireBearer, route } from "@/lib/http";
import { isVideoId } from "@/lib/ids";
import { completeVideo, getVideo, shareUrl } from "@/lib/videos";

export const dynamic = "force-dynamic";

export const POST = route<{ id: string }>(async (req, { id }) => {
  const denied = await requireBearer(req);
  if (denied) return denied;
  const video = isVideoId(id) ? await getVideo(id) : null;
  if (!video) return fail(404, "not_found", "No such video.");
  const result = await completeVideo(video);
  if (result === "missing_blob") return fail(409, "upload_missing", "The video file has not been uploaded yet.");
  if (result === "too_large") return fail(413, "too_large", "The uploaded file is over the size limit.");
  return json({ id: result.id, shareUrl: shareUrl(baseUrl(req), result.id), status: "ready" });
});
