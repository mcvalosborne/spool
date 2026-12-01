import { requireBearer, route } from "@/lib/http";
import { getEmbedCode } from "@/lib/owner-handlers";

export const dynamic = "force-dynamic";

/** Embed code for a video: {embedUrl, public, iframe, full}. */
export const GET = route<{ id: string }>(async (req, { id }) => (await requireBearer(req)) ?? getEmbedCode(req, id));
