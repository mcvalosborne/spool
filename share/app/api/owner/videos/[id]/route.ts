import { route } from "@/lib/http";
import { patchVideo, removeVideo } from "@/lib/owner-handlers";
import { requireOwner } from "@/lib/owner-route";

export const dynamic = "force-dynamic";
// Room for automatic AI tagging, which runs after the response when captions arrive.
export const maxDuration = 300;

export const PATCH = route<{ id: string }>(async (req, { id }) => requireOwner(req) ?? patchVideo(req, id));
export const DELETE = route<{ id: string }>(async (req, { id }) => requireOwner(req) ?? removeVideo(id));
