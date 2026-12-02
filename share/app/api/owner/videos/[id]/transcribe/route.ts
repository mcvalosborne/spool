import { fail, json, route } from "@/lib/http";
import { isVideoId } from "@/lib/ids";
import { requireOwner } from "@/lib/owner-route";
import { checkTranscript, startTranscript, TranscribeError } from "@/lib/transcribe";

export const dynamic = "force-dynamic";
// OpenAI answers in the request; a few minutes of audio can take a while.
export const maxDuration = 300;

async function guard(fn: () => Promise<unknown>): Promise<Response> {
  try {
    return json(await fn());
  } catch (e) {
    if (e instanceof TranscribeError) return fail(400, "transcribe_failed", e.message);
    throw e;
  }
}

/** "Make a transcript" on a video's page. */
export const POST = route<{ id: string }>(async (req, { id }) => {
  const denied = requireOwner(req);
  if (denied) return denied;
  if (!isVideoId(id)) return fail(404, "not_found", "No such video.");
  return guard(() => startTranscript(id));
});

/** Is it done yet? Saves the transcript when it is. */
export const GET = route<{ id: string }>(async (req, { id }) => {
  const denied = requireOwner(req);
  if (denied) return denied;
  if (!isVideoId(id)) return fail(404, "not_found", "No such video.");
  return guard(() => checkTranscript(id));
});
