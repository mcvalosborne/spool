import { requireBearer, route } from "@/lib/http";
import { getVideoDetail, patchVideo, removeVideo } from "@/lib/owner-handlers";

export const dynamic = "force-dynamic";
// Room for automatic AI tagging, which runs after the response when captions arrive.
export const maxDuration = 300;

export const GET = route<{ id: string }>(async (req, { id }) => (await requireBearer(req)) ?? getVideoDetail(req, id));
export const PATCH = route<{ id: string }>(async (req, { id }) => (await requireBearer(req)) ?? patchVideo(req, id));
export const DELETE = route<{ id: string }>(async (req, { id }) => (await requireBearer(req)) ?? removeVideo(id));
