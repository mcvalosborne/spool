import { json, route } from "@/lib/http";
import { storage, videoKey } from "@/lib/storage";
import { requireViewer } from "@/lib/viewer-route";

export const dynamic = "force-dynamic";

const PLAYBACK_URL_TTL_SEC = 2 * 60 * 60;

export const GET = route<{ id: string }>(async (req, { id }) => {
  const access = await requireViewer(req, id);
  if (access instanceof Response) return access;
  const { video } = access;
  const presigned = await (await storage()).presignDownload(videoKey(video.id, video.contentType), {
    expiresSec: PLAYBACK_URL_TTL_SEC,
    contentType: video.contentType,
  });
  // local driver: the stream route checks the gate again on every request
  return presigned
    ? json({ url: presigned, expiresInSec: PLAYBACK_URL_TTL_SEC })
    : json({ url: `/api/v/${video.id}/stream`, expiresInSec: null });
});
