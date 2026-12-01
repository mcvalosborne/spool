import { z } from "zod";
import { alreadyAiTagged, storeSuggestions } from "@/lib/ai";
import { fail, json, readJson, requireBearer, route } from "@/lib/http";
import { isVideoId } from "@/lib/ids";
import { getVideo } from "@/lib/videos";
import { addProposals } from "@/lib/proposals";

export const dynamic = "force-dynamic";

const bodySchema = z.strictObject({
  moments: z
    .array(
      z.strictObject({
        tagId: z.string().min(1).max(40),
        startSec: z.number().min(0).max(86_400),
        endSec: z.number().min(0).max(86_400),
        quote: z.string().max(2000).optional(),
      }),
    )
    .max(200),
  /** Topics the Mac's model noticed: proposed as new tags on the Tags page. */
  topics: z
    .array(z.strictObject({ name: z.string().min(1).max(80), description: z.string().max(300).optional() }))
    .max(10)
    .optional(),
});

/**
 * Tag suggestions made on the Mac with Apple's on-device model. Stored as AI suggestions, once
 * per video: a video that was already AI-tagged answers alreadyTagged and changes nothing.
 */
export const POST = route<{ id: string }>(async (req, { id }) => {
  const denied = await requireBearer(req);
  if (denied) return denied;
  if (!isVideoId(id)) return fail(404, "not_found", "No such video.");
  const video = await getVideo(id);
  if (!video) return fail(404, "not_found", "No such video.");
  const body = await readJson(req, bodySchema, 256 * 1024);
  if (!body.ok) return body.response;
  if (await alreadyAiTagged(id)) return json({ added: 0, skipped: body.data.moments.length, alreadyTagged: true, proposed: 0 });
  const proposed = body.data.topics?.length ? await addProposals(id, body.data.topics, "mac") : 0;
  const run = await storeSuggestions(
    video,
    body.data.moments.map((m) => ({ ...m, note: "Suggested on your Mac" })),
  );
  return json({ ...run, alreadyTagged: false, proposed });
});
