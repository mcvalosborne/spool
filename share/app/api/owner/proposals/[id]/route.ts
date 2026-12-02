import { after } from "next/server";
import { z } from "zod";
import { getAiSettings, tagVideoWithAi } from "@/lib/ai";
import { query } from "@/lib/db";
import { fail, json, readJson, route } from "@/lib/http";
import { requireOwner } from "@/lib/owner-route";
import { dismissProposal, getProposal, isProposalId, removeProposal } from "@/lib/proposals";
import { createTag, TagError } from "@/lib/tags";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** How long to wait for more "Add tag" presses before tagging. Tests set it to 0. */
const TAG_RUN_DELAY_MS = process.env.NODE_ENV === "test" ? 0 : 15_000;

async function markTagRequest(videoId: string, at: string): Promise<void> {
  await query(
    `insert into settings (key, value) values ($1, $2::text::jsonb)
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [`tag-request:${videoId}`, JSON.stringify(at)],
  );
}

async function lastTagRequest(videoId: string): Promise<string | null> {
  const rows = await query<{ value: unknown }>(`select value from settings where key = $1`, [`tag-request:${videoId}`]);
  const v = rows[0]?.value;
  return typeof v === "string" ? (v.startsWith('"') ? JSON.parse(v) : v) : null;
}

const schema = z.strictObject({ action: z.enum(["add", "dismiss"]) });

/**
 * Add a proposed tag to the owner's tags, or dismiss it. Adding with an AI key saved also tags
 * the videos the theme came up in, in the background.
 */
export const POST = route<{ id: string }>(async (req, { id }) => {
  const denied = requireOwner(req);
  if (denied) return denied;
  if (!isProposalId(id)) return fail(404, "not_found", "No such suggestion.");
  const body = await readJson(req, schema);
  if (!body.ok) return body.response;
  if (body.data.action === "dismiss") {
    return (await dismissProposal(id)) ? json({ dismissed: true }) : fail(404, "not_found", "No such suggestion.");
  }
  const p = await getProposal(id);
  if (!p) return fail(404, "not_found", "No such suggestion.");
  try {
    const tag = await createTag({ name: p.name, description: p.description });
    await removeProposal(id);
    const ai = await getAiSettings();
    const tagging = ai.hasKey && p.videos.length > 0;
    if (tagging) {
      const asked = new Date().toISOString();
      const videos = p.videos.slice(0, 10);
      await Promise.all(videos.map((v) => markTagRequest(v, asked)));
      const run = async () => {
        // Adding several suggestions in a row asks for one run per video, not one per tag:
        // wait a moment, and leave the video to a later request if one came in.
        await new Promise((r) => setTimeout(r, TAG_RUN_DELAY_MS));
        for (const v of videos) {
          if ((await lastTagRequest(v)) !== asked) continue;
          try {
            await tagVideoWithAi(v);
          } catch (e) {
            console.error(`[spool] tagging ${v} after adding ${p.name} failed:`, e instanceof Error ? e.message : e);
          }
        }
      };
      try {
        after(run);
      } catch {
        void run();
      }
    }
    return json({ tag, tagging });
  } catch (e) {
    if (e instanceof TagError) return fail(400, "invalid_input", e.message);
    throw e;
  }
});
