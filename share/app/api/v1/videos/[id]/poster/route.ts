import { fail, requireBearer, route } from "@/lib/http";
import { isVideoId } from "@/lib/ids";
import { receiveLocalUpload } from "@/lib/local-upload";
import { serveLocalFile, sniffImageType } from "@/lib/serve";
import { POSTER_CONTENT_TYPE, posterKey, storage } from "@/lib/storage";
import { getVideo } from "@/lib/videos";

export const dynamic = "force-dynamic";

const MAX_POSTER_BYTES = 10 * 1024 * 1024;

export const PUT = route<{ id: string }>((req, { id }) =>
  receiveLocalUpload(req, id, (video) =>
    video.hasPoster
      ? {
          key: posterKey(video.id),
          maxBytes: MAX_POSTER_BYTES,
          allowed: (type) => type === "image/jpeg" || type === "image/png" || type === "application/octet-stream",
        }
      : null,
  ),
);

/** Thumbnail for the Mac app's "Shared links" list. */
export const GET = route<{ id: string }>(async (req, { id }) => {
  const denied = await requireBearer(req);
  if (denied) return denied;
  const video = isVideoId(id) ? await getVideo(id) : null;
  if (!video?.hasPoster) return fail(404, "not_found", "No poster.");
  const key = posterKey(video.id);
  const presigned = await (await storage()).presignDownload(key, { expiresSec: 600, contentType: POSTER_CONTENT_TYPE });
  if (presigned) return new Response(null, { status: 302, headers: { Location: presigned, "Cache-Control": "no-store" } });
  return serveLocalFile(req, key, { contentType: await sniffImageType(key), cacheControl: "private, max-age=300" });
});
