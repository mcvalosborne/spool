import { aiPatchSchema, AiError, getAiSettings, updateAiSettings } from "@/lib/ai";
import { fail, json, readJson, route } from "@/lib/http";
import { requireOwner } from "@/lib/owner-route";

export const dynamic = "force-dynamic";

export const GET = route(async (req) => requireOwner(req) ?? json(await getAiSettings()));

export const POST = route(async (req) => {
  const denied = requireOwner(req);
  if (denied) return denied;
  const body = await readJson(req, aiPatchSchema);
  if (!body.ok) return body.response;
  try {
    return json(await updateAiSettings(body.data));
  } catch (e) {
    if (e instanceof AiError) return fail(400, "invalid_input", e.message);
    throw e;
  }
});
