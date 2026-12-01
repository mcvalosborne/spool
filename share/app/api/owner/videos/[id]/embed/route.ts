import { route } from "@/lib/http";
import { getEmbedCode } from "@/lib/owner-handlers";
import { requireOwner } from "@/lib/owner-route";

export const dynamic = "force-dynamic";

/** Dashboard copy of GET /api/v1/videos/<id>/embed. */
export const GET = route<{ id: string }>(async (req, { id }) => requireOwner(req) ?? getEmbedCode(req, id));
