import { query } from "@/lib/db";
import { fail, json, route } from "@/lib/http";
import { isVideoId } from "@/lib/ids";
import { requireOwner } from "@/lib/owner-route";

export const dynamic = "force-dynamic";

/** Accept every suggested moment on one video. */
export const POST = route<{ id: string }>(async (req, { id }) => {
  const denied = requireOwner(req);
  if (denied) return denied;
  if (!isVideoId(id)) return fail(404, "not_found", "No such video.");
  const rows = await query(`update tag_snippets set status = 'accepted' where video_id = $1 and status = 'suggested' returning id`, [id]);
  return json({ accepted: rows.length });
});
