import { route } from "@/lib/http";
import { requireOwner } from "@/lib/owner-route";
import { startUpload } from "@/lib/uploads";

export const dynamic = "force-dynamic";

/** Start an upload from the dashboard's browser recorder. */
export const POST = route(async (req) => requireOwner(req) ?? startUpload(req, (id) => `/api/owner/videos/${id}`));
