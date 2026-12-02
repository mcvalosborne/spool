import { json, readJson, route } from "@/lib/http";
import { requireOwner } from "@/lib/owner-route";
import { getTranscriptionSettings, transcriptionPatchSchema, updateTranscriptionSettings } from "@/lib/transcribe";

export const dynamic = "force-dynamic";

export const GET = route(async (req) => requireOwner(req) ?? json(await getTranscriptionSettings()));

export const POST = route(async (req) => {
  const denied = requireOwner(req);
  if (denied) return denied;
  const body = await readJson(req, transcriptionPatchSchema);
  if (!body.ok) return body.response;
  return json(await updateTranscriptionSettings(body.data));
});
