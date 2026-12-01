import { route } from "@/lib/http";
import { requireOwner } from "@/lib/owner-route";
import { patchTag, removeTag } from "@/lib/tag-handlers";

export const dynamic = "force-dynamic";

export const PATCH = route<{ id: string }>(async (req, { id }) => requireOwner(req) ?? patchTag(req, id));
export const DELETE = route<{ id: string }>(async (req, { id }) => requireOwner(req) ?? removeTag(id));
