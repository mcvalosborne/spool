import { env } from "./env";
import { fail, json, requireBearer } from "./http";
import { isVideoId } from "./ids";
import { posterKey, storage, videoKey } from "./storage";
import { UploadTooLargeError, writeLocal } from "./storage/local";
import { getVideo, type Video } from "./videos";

type LocalTarget = { key: string; maxBytes: number; allowed: (contentType: string) => boolean };

const MAX_POSTER_BYTES = 10 * 1024 * 1024;

/** The video file itself. */
export const videoTarget = (video: Video): LocalTarget => ({
  key: videoKey(video.id, video.contentType),
  maxBytes: env().maxUploadBytes,
  allowed: (type) => type === video.contentType || type === "application/octet-stream",
});

/** The poster frame, only for videos created with `hasPoster`. */
export const posterTarget = (video: Video): LocalTarget | null =>
  video.hasPoster
    ? {
        key: posterKey(video.id),
        maxBytes: MAX_POSTER_BYTES,
        allowed: (type) => type === "image/jpeg" || type === "image/png" || type === "application/octet-stream",
      }
    : null;

/**
 * PUT handler for the local storage driver. The body is streamed to disk chunk by
 * chunk, so a 500 MB recording never sits in memory.
 */
export async function receiveLocalUpload(
  req: Request,
  id: string,
  pick: (video: Video) => LocalTarget | null,
  /** Who may upload: the bearer token by default, the owner's cookie for the dashboard recorder. */
  auth: (req: Request) => Promise<Response | null> | Response | null = requireBearer,
): Promise<Response> {
  const denied = await auth(req);
  if (denied) return denied;
  if ((await storage()).kind !== "local") {
    return fail(409, "wrong_driver", "This server stores files in S3. Upload to the presigned URL instead.");
  }
  const video = isVideoId(id) ? await getVideo(id) : null;
  if (!video) return fail(404, "not_found", "No such video.");
  if (video.status === "ready") return fail(409, "already_complete", "This video is already complete.");
  const target = pick(video);
  if (!target) return fail(409, "not_expected", "This video was created without that file.");

  const contentType = (req.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  if (!target.allowed(contentType)) return fail(415, "unsupported_type", "Unexpected Content-Type for this upload.");
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > target.maxBytes) return fail(413, "too_large", "Upload is over the size limit.");
  if (!req.body) return fail(400, "empty_body", "Send the file as the request body.");

  try {
    const bytes = await writeLocal(target.key, req.body, target.maxBytes);
    if (bytes === 0) return fail(400, "empty_body", "Send the file as the request body.");
    return json({ ok: true, bytes });
  } catch (err) {
    if (err instanceof UploadTooLargeError) return fail(413, "too_large", "Upload is over the size limit.");
    throw err;
  }
}
