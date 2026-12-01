import { AiError, findThemes } from "@/lib/ai";
import { fail, json, route } from "@/lib/http";
import { requireOwner } from "@/lib/owner-route";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** "Find themes": ask the AI for tags that recur across the latest videos. */
export const POST = route(async (req) => {
  const denied = requireOwner(req);
  if (denied) return denied;
  try {
    return json(await findThemes());
  } catch (e) {
    if (e instanceof AiError) return fail(400, "ai_failed", e.message);
    throw e;
  }
});
