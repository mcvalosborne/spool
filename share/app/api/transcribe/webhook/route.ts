import { z } from "zod";
import { fail, json, readJson, route } from "@/lib/http";
import { checkTranscript, videoForJob, webhookAllowed } from "@/lib/transcribe";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** AssemblyAI calls this when a transcript finishes, with the secret header Spool gave it. */
export const POST = route(async (req) => {
  if (!webhookAllowed(req.headers.get("x-spool-webhook"))) return fail(401, "unauthorized", "Not allowed.");
  const body = await readJson(req, z.object({ transcript_id: z.string().max(100), status: z.string().max(40) }));
  if (!body.ok) return body.response;
  const videoId = await videoForJob(body.data.transcript_id);
  if (!videoId) return json({ ok: true, ignored: true });
  try {
    return json(await checkTranscript(videoId));
  } catch (e) {
    console.error("[spool] transcript webhook:", e instanceof Error ? e.message : e);
    return json({ ok: false });
  }
});
