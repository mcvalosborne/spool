import { baseUrl, json, requireBearer, route } from "@/lib/http";
import { startUpload } from "@/lib/uploads";
import { listVideosWithStats, toApiVideo } from "@/lib/videos";

export const dynamic = "force-dynamic";

export const GET = route(async (req) => {
  const denied = await requireBearer(req);
  if (denied) return denied;
  const base = baseUrl(req);
  const videos = await listVideosWithStats();
  return json({ videos: videos.map(({ video, stats }) => toApiVideo(video, stats, base)) });
});

export const POST = route(async (req) => (await requireBearer(req)) ?? startUpload(req, (id) => `/api/v1/videos/${id}`));
