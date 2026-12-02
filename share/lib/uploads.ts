import { env } from "./env";
import { baseUrl, fail, json, readJson } from "./http";
import { isVideoId } from "./ids";
import { POSTER_CONTENT_TYPE, posterKey, storage, videoKey, type UploadTarget } from "./storage";
import { completeVideo, createVideo, createVideoSchema, getVideo, shareUrl } from "./videos";

/**
 * Upload steps shared by the Mac app (/api/v1, bearer token) and the dashboard's
 * browser recorder (/api/owner, owner cookie). Auth happens in the route.
 * `localPath` is where this caller PUTs files when storage is local, e.g. /api/v1/videos/<id>.
 */
export async function startUpload(req: Request, localPath: (id: string) => string): Promise<Response> {
  const body = await readJson(req, createVideoSchema);
  if (!body.ok) return body.response;
  if (body.data.sizeBytes > env().maxUploadBytes) {
    return fail(413, "too_large", `Videos are limited to ${env().maxUploadBytes} bytes.`);
  }

  const video = await createVideo(body.data);
  const base = baseUrl(req);
  const store = await storage();

  // s3: presigned PUT straight to the bucket. local: this server's own PUT routes,
  // which check the caller's credentials again.
  const upload: UploadTarget = (await store.presignUpload(videoKey(video.id, video.contentType), video.contentType)) ?? {
    url: `${base}${localPath(video.id)}/blob`,
    method: "PUT",
    headers: { "Content-Type": video.contentType },
  };
  const posterUpload: UploadTarget | null = video.hasPoster
    ? ((await store.presignUpload(posterKey(video.id), POSTER_CONTENT_TYPE)) ?? {
        url: `${base}${localPath(video.id)}/poster`,
        method: "PUT",
        headers: { "Content-Type": POSTER_CONTENT_TYPE },
      })
    : null;

  return json({ id: video.id, shareUrl: shareUrl(base, video.id), upload, posterUpload }, 201);
}

export async function finishUpload(req: Request, id: string): Promise<Response> {
  const video = isVideoId(id) ? await getVideo(id) : null;
  if (!video) return fail(404, "not_found", "No such video.");
  const result = await completeVideo(video);
  if (result === "missing_blob") return fail(409, "upload_missing", "The video file has not been uploaded yet.");
  if (result === "too_large") return fail(413, "too_large", "The uploaded file is over the size limit.");
  return json({ id: result.id, shareUrl: shareUrl(baseUrl(req), result.id), status: "ready" });
}
