import { AiError, tagVideoWithAi } from "@/lib/ai";
import { fail, json, route } from "@/lib/http";
import { isVideoId } from "@/lib/ids";
import { requireOwner } from "@/lib/owner-route";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** "Suggest tags with AI" on a video's page. */
export const POST = route<{ id: string }>(async (req, { id }) => {
  const denied = requireOwner(req);
  if (denied) return denied;
  if (!isVideoId(id)) return fail(404, "not_found", "No such video.");
  try {
    return json(await tagVideoWithAi(id));
  } catch (e) {
    if (e instanceof AiError) return fail(400, "ai_failed", e.message);
    throw e;
  }
});
