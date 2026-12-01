import { after } from "next/server";
import { z } from "zod";
import { getAiSettings, tagVideoWithAi } from "@/lib/ai";
import { fail, json, readJson, route } from "@/lib/http";
import { requireOwner } from "@/lib/owner-route";
import { dismissProposal, getProposal, isProposalId, removeProposal } from "@/lib/proposals";
import { createTag, TagError } from "@/lib/tags";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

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
      const run = async () => {
        for (const v of p.videos.slice(0, 10)) {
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
