import { toWebVtt } from "@/lib/captions";
import { notAvailable, route } from "@/lib/http";
import { requireViewer } from "@/lib/viewer-route";

export const dynamic = "force-dynamic";

/** The <track> on the viewer page. Same gate as the video itself. */
export const GET = route<{ id: string }>(async (req, { id }) => {
  const access = await requireViewer(req, id);
  if (access instanceof Response) return access;
  if (!access.video.captions || (access.video.captionsHidden && !access.isOwner)) return notAvailable();
  return new Response(toWebVtt(access.video.captions), {
    headers: { "Content-Type": "text/vtt; charset=utf-8", "Cache-Control": "private, no-store" },
  });
});
