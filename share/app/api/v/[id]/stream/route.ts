import { fail, route } from "@/lib/http";
import { serveLocalFile } from "@/lib/serve";
import { storage, videoKey } from "@/lib/storage";
import { requireViewer } from "@/lib/viewer-route";

export const dynamic = "force-dynamic";

const handler = route<{ id: string }>(async (req, { id }) => {
  const access = await requireViewer(req, id);
  if (access instanceof Response) return access;
  if ((await storage()).kind !== "local") return fail(404, "not_available", "This link is not available.");
  const { video } = access;
  return serveLocalFile(req, videoKey(video.id, video.contentType), { contentType: video.contentType });
});

export const GET = handler;
export const HEAD = handler;
