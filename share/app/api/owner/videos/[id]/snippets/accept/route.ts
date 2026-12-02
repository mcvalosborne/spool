import { z } from "zod";
import { query } from "@/lib/db";
import { fail, json, readJson, route } from "@/lib/http";
import { isVideoId } from "@/lib/ids";
import { requireOwner } from "@/lib/owner-route";

export const dynamic = "force-dynamic";

/** Accept every suggested moment on one video, or only one tag's with { "tagId": "…" }. */
export const POST = route<{ id: string }>(async (req, { id }) => {
  const denied = requireOwner(req);
  if (denied) return denied;
  if (!isVideoId(id)) return fail(404, "not_found", "No such video.");
  const body = await readJson(req, z.strictObject({ tagId: z.string().max(40).optional() }));
  if (!body.ok) return body.response;
  const tagId = body.data.tagId;
  const rows = await query(
    `update tag_snippets set status = 'accepted'
      where video_id = $1 and status = 'suggested' ${tagId ? "and tag_id = $2" : ""} returning id`,
    tagId ? [id, tagId] : [id],
  );
  return json({ accepted: rows.length });
});
