import { after } from "next/server";
import { route } from "@/lib/http";
import { requireOwner } from "@/lib/owner-route";
import { autoTranscribeIfEnabled } from "@/lib/transcribe";
import { finishUpload } from "@/lib/uploads";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Finish a browser recording's upload, then transcribe it in the background if a key is saved. */
export const POST = route<{ id: string }>(async (req, { id }) => {
  const denied = requireOwner(req);
  if (denied) return denied;
  const res = await finishUpload(req, id);
  if (res.ok) {
    try {
      after(() => autoTranscribeIfEnabled(id));
    } catch {
      void autoTranscribeIfEnabled(id);
    }
  }
  return res;
});
