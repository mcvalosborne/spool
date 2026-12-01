import { describe, expect, it } from "vitest";
import { POST as mcpRoute } from "@/app/api/mcp/route";
import { GET as embedRoute } from "@/app/api/owner/videos/[id]/embed/route";
import { DELETE as delSnippet, PATCH as patchSnippet } from "@/app/api/owner/snippets/[id]/route";
import { DELETE as delTag, PATCH as patchTag } from "@/app/api/owner/tags/[id]/route";
import { GET as getTags, POST as postTag } from "@/app/api/owner/tags/route";
import { GET as getSnips, POST as postSnips } from "@/app/api/owner/videos/[id]/snippets/route";
import { listSnippets, publicTagsFor, quoteFor } from "@/lib/tags";
import { videoJsonLd } from "@/lib/seo";
import { getVideo } from "@/lib/videos";
import { ownerCookie } from "@/lib/session";
import { ctx, readyVideo, req, TOKEN } from "./helpers";

const owner = () => ownerCookie().split(";")[0]!;
const uniq = (s: string) => `${s} ${Math.random().toString(36).slice(2, 7)}`;

const CAPTIONS = [
  [0, 4, "Welcome to the demo."],
  [5, 9, "The price is twenty dollars a seat."],
  [10, 14, "Our competitor charges more."],
  [20, 24, "Questions in the comments please."],
];

async function newTag(body: Record<string, unknown>) {
  const res = await postTag(req("POST", "/api/owner/tags", { cookie: owner(), json: body }), ctx({}));
  return { status: res.status, body: (await res.json()) as { id: string; name: string; color: string; public: boolean; message?: string } };
}

async function mcp(name: string, args: Record<string, unknown>) {
  const res = await mcpRoute(
    req("POST", "/api/mcp", {
      bearer: TOKEN(),
      origin: false,
      json: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
    }),
  );
  return ((await res.json()) as { result: { isError?: boolean; structuredContent?: Record<string, unknown>; content: { text: string }[] } }).result;
}

describe("tags in the dashboard", () => {
  it("needs the owner, from this site", async () => {
    expect((await getTags(req("GET", "/api/owner/tags", { headers: { "sec-fetch-site": "same-origin" } }), ctx({}))).status).toBe(401);
    const cross = await postTag(req("POST", "/api/owner/tags", { cookie: owner(), origin: "https://evil.example", json: { name: "X" } }), ctx({}));
    expect(cross.status).toBe(403);
  });

  it("creates, renames and refuses duplicates or bad colours", async () => {
    const name = uniq("Pricing");
    const a = await newTag({ name, description: "Any mention of cost" });
    expect(a.status).toBe(201);
    expect(a.body.public).toBe(false);
    expect(a.body.color).toMatch(/^#[0-9a-f]{6}$/);
    expect((await newTag({ name: name.toUpperCase() })).status).toBe(400);
    expect((await newTag({ name: uniq("X"), color: "red" })).status).toBe(400);
    const renamed = await patchTag(
      req("PATCH", `/api/owner/tags/${a.body.id}`, { cookie: owner(), json: { name: `${name}!`, public: true } }),
      ctx({ id: a.body.id }),
    );
    expect(await renamed.json()).toMatchObject({ name: `${name}!`, public: true });
  });

  it("tags moments, fills the quote from the transcript, and accepts or removes them", async () => {
    const v = await readyVideo({ durationSec: 30, patch: { captions: CAPTIONS } });
    const tag = (await newTag({ name: uniq("Price") })).body;
    const added = await postSnips(
      req("POST", `/api/owner/videos/${v.id}/snippets`, {
        cookie: owner(),
        json: { snippets: [{ tagId: tag.id, startSec: 5, endSec: 9 }, { tagId: tag.id, startSec: 25, endSec: 99, status: "suggested" }] },
      }),
      ctx({ id: v.id }),
    );
    expect(added.status).toBe(201);
    const [first, second] = ((await added.json()) as { snippets: { id: string; quote: string; endSec: number; status: string }[] }).snippets;
    expect(first!.quote).toBe("The price is twenty dollars a seat.");
    expect(second!.endSec).toBe(30);
    expect(second!.status).toBe("suggested");

    const accepted = await patchSnippet(
      req("PATCH", `/api/owner/snippets/${second!.id}`, { cookie: owner(), json: { status: "accepted" } }),
      ctx({ id: second!.id }),
    );
    expect(await accepted.json()).toMatchObject({ status: "accepted" });
    expect((await delSnippet(req("DELETE", `/api/owner/snippets/${first!.id}`, { cookie: owner() }), ctx({ id: first!.id }))).status).toBe(200);
    const left = (await (await getSnips(req("GET", `/api/owner/videos/${v.id}/snippets`, { cookie: owner(), headers: { "sec-fetch-site": "same-origin" } }), ctx({ id: v.id }))).json()) as { snippets: unknown[] };
    expect(left.snippets).toHaveLength(1);

    const bad = await postSnips(
      req("POST", `/api/owner/videos/${v.id}/snippets`, { cookie: owner(), json: { snippets: [{ tagId: "nope12345678", startSec: 1, endSec: 2 }] } }),
      ctx({ id: v.id }),
    );
    expect(bad.status).toBe(400);
  });

  it("deleting a tag deletes its moments", async () => {
    const v = await readyVideo({ durationSec: 30, patch: { captions: CAPTIONS } });
    const tag = (await newTag({ name: uniq("Temp") })).body;
    await postSnips(req("POST", `/api/owner/videos/${v.id}/snippets`, { cookie: owner(), json: { snippets: [{ tagId: tag.id, startSec: 0, endSec: 4 }] } }), ctx({ id: v.id }));
    expect((await delTag(req("DELETE", `/api/owner/tags/${tag.id}`, { cookie: owner() }), ctx({ id: tag.id }))).status).toBe(200);
    expect(await listSnippets({ videoId: v.id })).toHaveLength(0);
  });

  it("picks the spoken words for a span", () => {
    expect(quoteFor(CAPTIONS as [number, number, string][], 5, 14)).toBe("The price is twenty dollars a seat. Our competitor charges more.");
    expect(quoteFor(null, 0, 5)).toBe("");
  });
});

describe("tagging through MCP", () => {
  it("creates tags, adds suggested moments, finds and accepts them", async () => {
    const v = await readyVideo({ durationSec: 30, patch: { captions: CAPTIONS } });
    const name = uniq("Competitors");
    const created = await mcp("save_tag", { name, description: "Mentions of rival products" });
    expect(created.structuredContent).toMatchObject({ created: true });
    const again = await mcp("save_tag", { name: name.toLowerCase(), color: "#3fb7d6" });
    expect(again.structuredContent).toMatchObject({ created: false, tag: { color: "#3fb7d6" } });

    const unknown = await mcp("tag_moments", { video_id: v.id, moments: [{ tag: "Nope", start_sec: 1, end_sec: 2 }] });
    expect(unknown.isError).toBe(true);
    expect(unknown.content[0]!.text).toContain("save_tag");

    const tagged = await mcp("tag_moments", {
      video_id: v.id,
      moments: [{ tag: name, start_sec: 10, end_sec: 14, note: "names a rival", confidence: 0.8 }],
    });
    expect(tagged.structuredContent).toMatchObject({ added: 1, status: "suggested" });

    const found = await mcp("get_moments", { tag: name, status: "suggested" });
    const moment = (found.structuredContent as { moments: { id: string; quote: string; link: string; source: string }[] }).moments[0]!;
    expect(moment.quote).toBe("Our competitor charges more.");
    expect(moment.source).toBe("ai");
    expect(moment.link).toContain(`/v/${v.id}?t=10`);

    const ok = await mcp("update_moment", { id: moment.id, status: "accepted" });
    expect(ok.structuredContent).toMatchObject({ status: "accepted" });
    const gone = await mcp("update_moment", { id: moment.id, remove: true });
    expect(gone.structuredContent).toMatchObject({ removed: true });
  });
});

describe("public tags", () => {
  it("show only public tags with accepted moments, and reach search data only for public videos", async () => {
    const v = await readyVideo({ durationSec: 30, patch: { captions: CAPTIONS } });
    const topic = (await newTag({ name: uniq("Onboarding"), public: true })).body;
    const internal = (await newTag({ name: uniq("Objection") })).body;
    const pending = (await newTag({ name: uniq("Roadmap"), public: true })).body;
    await postSnips(
      req("POST", `/api/owner/videos/${v.id}/snippets`, {
        cookie: owner(),
        json: {
          snippets: [
            { tagId: topic.id, startSec: 5, endSec: 9 },
            { tagId: internal.id, startSec: 10, endSec: 14 },
            { tagId: pending.id, startSec: 20, endSec: 24, status: "suggested" },
          ],
        },
      }),
      ctx({ id: v.id }),
    );
    const shown = await publicTagsFor(v.id);
    expect(shown.map((t) => t.name)).toEqual([topic.name]);
    expect(shown[0]!.moments).toEqual([5]);

    const video = (await getVideo(v.id))!;
    expect(videoJsonLd(video, "https://x.test", null, true, [topic.name])).toMatchObject({ keywords: topic.name });

    const embedPrivate = (await (await embedRoute(req("GET", `/api/owner/videos/${v.id}/embed`, { cookie: owner(), headers: { "sec-fetch-site": "same-origin" } }), ctx({ id: v.id }))).json()) as { full: string };
    expect(embedPrivate.full).not.toContain(topic.name);
    await mcp("update_video", { id: v.id, public: true });
    const embedPublic = (await (await embedRoute(req("GET", `/api/owner/videos/${v.id}/embed`, { cookie: owner(), headers: { "sec-fetch-site": "same-origin" } }), ctx({ id: v.id }))).json()) as { full: string };
    expect(embedPublic.full).toContain(`"keywords":"${topic.name}"`);
    expect(embedPublic.full).not.toContain(internal.name);
  });
});
