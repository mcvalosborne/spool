import { z } from "zod";
import { fail, json, readJson, route } from "@/lib/http";
import { requireOwner } from "@/lib/owner-route";
import { patchTag, removeTag } from "@/lib/tag-handlers";
import { isTagId, mergeTag, TagError } from "@/lib/tags";

export const dynamic = "force-dynamic";

export const PATCH = route<{ id: string }>(async (req, { id }) => requireOwner(req) ?? patchTag(req, id));
export const DELETE = route<{ id: string }>(async (req, { id }) => requireOwner(req) ?? removeTag(id));

/** Merge this tag into another: { "mergeInto": "<tag id>" }. */
export const POST = route<{ id: string }>(async (req, { id }) => {
  const denied = requireOwner(req);
  if (denied) return denied;
  const body = await readJson(req, z.strictObject({ mergeInto: z.string() }));
  if (!body.ok) return body.response;
  if (!isTagId(id) || !isTagId(body.data.mergeInto)) return fail(404, "not_found", "No such tag.");
  try {
    const moved = await mergeTag(id, body.data.mergeInto);
    return moved === null ? fail(404, "not_found", "No such tag.") : json({ merged: true, moved });
  } catch (e) {
    if (e instanceof TagError) return fail(400, "invalid_input", e.message);
    throw e;
  }
});
