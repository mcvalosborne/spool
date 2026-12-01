import { AiError, testAi } from "@/lib/ai";
import { fail, json, route } from "@/lib/http";
import { requireOwner } from "@/lib/owner-route";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Sends a one-line transcript to check the key and model. */
export const POST = route(async (req) => {
  const denied = requireOwner(req);
  if (denied) return denied;
  try {
    return json({ message: await testAi() });
  } catch (e) {
    if (e instanceof AiError) return fail(400, "ai_failed", e.message);
    throw e;
  }
});
