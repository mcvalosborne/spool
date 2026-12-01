import { env } from "@/lib/env";
import { baseUrl, fail, json, readJson, requireBearer, route } from "@/lib/http";
import { POSTER_CONTENT_TYPE, posterKey, storage, videoKey, type UploadTarget } from "@/lib/storage";
import { createVideo, createVideoSchema, listVideosWithStats, shareUrl, toApiVideo } from "@/lib/videos";

export const dynamic = "force-dynamic";

export const GET = route(async (req) => {
  const denied = await requireBearer(req);
  if (denied) return denied;
  const base = baseUrl(req);
  const videos = await listVideosWithStats();
  return json({ videos: videos.map(({ video, stats }) => toApiVideo(video, stats, base)) });
});

export const POST = route(async (req) => {
  const denied = await requireBearer(req);
  if (denied) return denied;
  const body = await readJson(req, createVideoSchema);
  if (!body.ok) return body.response;
  if (body.data.sizeBytes > env().maxUploadBytes) {
    return fail(413, "too_large", `Videos are limited to ${env().maxUploadBytes} bytes.`);
  }

  const video = await createVideo(body.data);
  const base = baseUrl(req);
  const store = await storage();

  // s3: presigned PUT straight to the bucket. local: this server's own PUT routes,
  // which need the caller's bearer token again (never echoed back here).
  const upload: UploadTarget = (await store.presignUpload(videoKey(video.id, video.contentType), video.contentType)) ?? {
    url: `${base}/api/v1/videos/${video.id}/blob`,
    method: "PUT",
    headers: { "Content-Type": video.contentType },
  };
  const posterUpload: UploadTarget | null = video.hasPoster
    ? ((await store.presignUpload(posterKey(video.id), POSTER_CONTENT_TYPE)) ?? {
        url: `${base}/api/v1/videos/${video.id}/poster`,
        method: "PUT",
        headers: { "Content-Type": POSTER_CONTENT_TYPE },
      })
    : null;

  return json({ id: video.id, shareUrl: shareUrl(base, video.id), upload, posterUpload }, 201);
});
