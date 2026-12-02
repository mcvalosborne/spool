import { describe, expect, it } from "vitest";
import { POST as mergeRoute } from "@/app/api/owner/tags/[id]/route";
import { addProposals, listProposals } from "@/lib/proposals";
import { similarTags, tagWords } from "@/lib/tag-similarity";
import { addSnippets, createTag, libraryTagSummary, listSnippets, listTags } from "@/lib/tags";
import { getVideo } from "@/lib/videos";
import { ownerCookie } from "@/lib/session";
import { ctx, readyVideo, req } from "./helpers";

const owner = () => ownerCookie().split(";")[0]!;

describe("tag names that mean the same thing", () => {
  it("matches plurals, word stems and reordering", () => {
    expect(tagWords("Feedback Requests")).toEqual(["feedback", "request"]);
    expect(similarTags("Feedback Requests", "Feedback Request")).toBe(true);
    expect(similarTags("Gameplay Features", "Game Features")).toBe(true);
    expect(similarTags("AI-Built Projects", "Built with AI")).toBe(true);
    expect(similarTags("Customer stories", "customer story")).toBe(true);
  });

  it("keeps different themes apart", () => {
    expect(similarTags("Pricing", "Pricing objections")).toBe(false);
    expect(similarTags("Closing remarks", "Feedback Request")).toBe(false);
    expect(similarTags("Onboarding", "Offboarding")).toBe(false);
  });
});

describe("suggested tags", () => {
  it("folds near-duplicates into one suggestion with both videos", async () => {
    const a = await readyVideo({ title: "Demo A" });
    const b = await readyVideo({ title: "Demo B" });
    await addProposals(a.id, [{ name: "Feedback Requests", description: "Asking for feedback" }], "ai");
    const added = await addProposals(b.id, [{ name: "Feedback Request" }, { name: "Built with AI" }], "ai");
    expect(added).toBe(1);
    const list = await listProposals();
    const fb = list.filter((p) => similarTags(p.name, "feedback request"));
    expect(fb).toHaveLength(1);
    expect(fb[0]!.videos.sort()).toEqual([a.id, b.id].sort());
  });

  it("drops a suggestion that matches a tag the owner already has", async () => {
    await createTag({ name: "Game features", description: "", color: "#4c63f0", public: false });
    expect(await addProposals(null, [{ name: "Gameplay Features" }], "ai")).toBe(0);
    expect((await listProposals()).some((p) => p.name === "Gameplay Features")).toBe(false);
  });
});

describe("merging tags", () => {
  it("moves moments across, drops repeats, deletes the old tag and shows in the library summary", async () => {
    const v = await readyVideo({ title: "Merge me", durationSec: 60 });
    const video = (await getVideo(v.id))!;
    const keep = await createTag({ name: "Pricing", description: "", color: "#ff6a3d", public: false });
    const dup = await createTag({ name: "Price talk", description: "Mentions of cost", color: "#3dbe8b", public: false });
    await addSnippets(video, [
      { tagId: keep.id, startSec: 10, endSec: 15 },
      { tagId: dup.id, startSec: 10.2, endSec: 15.1 },
      { tagId: dup.id, startSec: 30, endSec: 35 },
    ]);

    const res = await mergeRoute(
      req("POST", `/api/owner/tags/${dup.id}`, { cookie: owner(), json: { mergeInto: keep.id } }),
      ctx({ id: dup.id }),
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { moved: number }).moved).toBe(1);

    const tags = await listTags();
    expect(tags.find((t) => t.id === dup.id)).toBeUndefined();
    expect(tags.find((t) => t.id === keep.id)?.description).toBe("Mentions of cost");
    const moments = await listSnippets({ videoId: v.id });
    expect(moments.map((m) => m.tagId)).toEqual([keep.id, keep.id]);

    const summary = (await libraryTagSummary()).get(v.id);
    expect(summary?.tags).toEqual([{ tagId: keep.id, count: 2 }]);

    const self = await mergeRoute(
      req("POST", `/api/owner/tags/${keep.id}`, { cookie: owner(), json: { mergeInto: keep.id } }),
      ctx({ id: keep.id }),
    );
    expect(self.status).toBe(400);
  });
});

describe("repeated moments", () => {
  it("keeps one of each, preferring an accepted moment", async () => {
    const { dedupeSnippets } = await import("@/lib/tags");
    const v = await readyVideo({ title: "Ridge Runner", durationSec: 120 });
    const video = (await getVideo(v.id))!;
    const tag = await createTag({ name: "Flying", description: "", color: "#e3b341", public: false });
    const other = await createTag({ name: "Controls", description: "", color: "#4c63f0", public: false });
    await addSnippets(video, [
      { tagId: tag.id, startSec: 14, endSec: 27, status: "suggested", source: "ai" },
      { tagId: tag.id, startSec: 14, endSec: 27, status: "suggested", source: "ai" },
      { tagId: tag.id, startSec: 14.2, endSec: 26, status: "suggested", source: "ai" },
      { tagId: tag.id, startSec: 28, endSec: 40, status: "accepted" },
      { tagId: tag.id, startSec: 28, endSec: 40, status: "suggested", source: "ai" },
      { tagId: tag.id, startSec: 28.1, endSec: 40, status: "accepted" },
      { tagId: tag.id, startSec: 60, endSec: 70, status: "suggested", source: "ai" },
      // Same lines, different tag: both stay.
      { tagId: other.id, startSec: 14, endSec: 27, status: "suggested", source: "ai" },
    ]);
    expect(await dedupeSnippets(v.id)).toBe(4);
    const left = await listSnippets({ videoId: v.id });
    const mine = left.filter((s) => s.tagId === tag.id).sort((a, b) => a.startSec - b.startSec);
    // One of the three copies at 0:14 stays (which one is arbitrary within a single batch).
    expect(mine.map((s) => Math.floor(s.startSec))).toEqual([14, 28, 60]);
    expect(mine.map((s) => s.status)).toEqual(["suggested", "accepted", "suggested"]);
    expect(left.filter((s) => s.tagId === other.id)).toHaveLength(1);
    expect(await dedupeSnippets(v.id)).toBe(0);
  });
});
