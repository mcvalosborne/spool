import { describe, expect, it } from "vitest";
import { GET as embedRoute } from "@/app/api/v1/videos/[id]/embed/route";
import { GET as detailRoute, PATCH as patchRoute } from "@/app/api/v1/videos/[id]/route";
import sitemap from "@/app/sitemap";
import { embedCode, isoDuration, jsonLdText, transcriptSections, videoJsonLd } from "@/lib/seo";
import { getVideo, isPublic, listPublicVideos, type Video } from "@/lib/videos";
import { ctx, readyVideo, req, TOKEN } from "./helpers";

const patch = (id: string, json: Record<string, unknown>) =>
  patchRoute(req("PATCH", `/api/v1/videos/${id}`, { bearer: TOKEN(), json }), ctx({ id }));

const captions: [number, number, string][] = [
  [0, 2, "Hi, I'm Ada."],
  [2, 4, "Today: the rollout plan."],
  [9, 11, "First, the pilot team."],
  [30, 32, "Then the wider roll-out."],
];

describe("public videos", () => {
  it("are private by default and can be switched on with a description", async () => {
    const v = await readyVideo({ title: "Rollout plan" });
    const before = await (await detailRoute(req("GET", `/api/v1/videos/${v.id}`, { bearer: TOKEN() }), ctx({ id: v.id }))).json();
    expect(before).toMatchObject({ public: false, publicActive: false, description: null });
    expect(before.embedUrl).toBe(`http://spool.test/v/${v.id}/embed`);

    const res = await patch(v.id, { public: true, description: "  How we roll Claude out.\nIn two steps. " });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ public: true, publicActive: true, description: "How we roll Claude out. In two steps." });
    expect((await listPublicVideos()).map((x) => x.id)).toContain(v.id);
  });

  it("stop counting as public while gated, revoked or expired", async () => {
    const v = await readyVideo();
    await patch(v.id, { public: true, password: "letmein" });
    expect(isPublic((await getVideo(v.id))!)).toBe(false);
    await patch(v.id, { password: null, requireEmail: true });
    expect(isPublic((await getVideo(v.id))!)).toBe(false);
    await patch(v.id, { requireEmail: false, revoked: true });
    expect(isPublic((await getVideo(v.id))!)).toBe(false);
    await patch(v.id, { revoked: false, expiresAt: "2001-01-01T00:00:00Z" });
    expect(isPublic((await getVideo(v.id))!)).toBe(false);
    expect((await listPublicVideos()).map((x) => x.id)).not.toContain(v.id);
    await patch(v.id, { expiresAt: null });
    expect(isPublic((await getVideo(v.id))!)).toBe(true);
  });

  it("are listed in the sitemap with video details; private ones aren't", async () => {
    const pub = await readyVideo({ title: "Public one" });
    const priv = await readyVideo({ title: "Private one" });
    await patch(pub.id, { public: true });
    const urls = (await sitemap()).map((e) => e.url);
    expect(urls.some((u) => u.endsWith(`/v/${pub.id}`))).toBe(true);
    expect(urls.some((u) => u.endsWith(`/v/${priv.id}`))).toBe(false);
    const entry = (await sitemap()).find((e) => e.url.endsWith(`/v/${pub.id}`));
    expect(entry?.videos?.[0]).toMatchObject({ title: "Public one", player_loc: expect.stringContaining(`/v/${pub.id}/embed`) });
  });
});

describe("embed code API", () => {
  it("needs the token", async () => {
    const res = await embedRoute(req("GET", `/api/v1/videos/${"a".repeat(22)}/embed`), ctx({ id: "a".repeat(22) }));
    expect(res.status).toBe(401);
  });

  it("refuses a gated link and returns code for an open one", async () => {
    const v = await readyVideo({ title: 'Plan <script>alert("x")</script>' });
    await patch(v.id, { password: "secret", captions });
    const gated = await embedRoute(req("GET", `/api/v1/videos/${v.id}/embed`, { bearer: TOKEN() }), ctx({ id: v.id }));
    expect(gated.status).toBe(409);

    await patch(v.id, { password: null });
    const res = await embedRoute(req("GET", `/api/v1/videos/${v.id}/embed`, { bearer: TOKEN() }), ctx({ id: v.id }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { iframe: string; full: string; embedUrl: string; public: boolean };
    expect(body.public).toBe(false);
    expect(body.iframe).toContain(`src="http://spool.test/v/${v.id}/embed"`);
    expect(body.iframe).not.toContain("<script>alert");
    expect(body.full).toContain("<summary>Transcript</summary>");
    expect(body.full).toContain("Today: the rollout plan.");
    expect(body.full).toContain('<script type="application/ld+json">');
    // The only <script tag is the structured data; the title's script is escaped inside it.
    expect(body.full.match(/<script/g)).toHaveLength(1);
  });
});

describe("seo helpers", () => {
  const base: Video = {
    id: "v".repeat(22),
    title: "Rollout",
    folder: null,
    status: "ready",
    durationSec: 212.4,
    width: 1920,
    height: 1080,
    sizeBytes: 1,
    contentType: "video/mp4",
    hasPoster: true,
    passwordHash: null,
    expiresAt: null,
    requireEmail: false,
    allowComments: true,
    allowDownload: false,
    revoked: false,
    createdAt: "2026-11-30T12:00:00.000Z",
    captions,
    captionsHidden: false,
    chapters: [
      [0, "Intro"],
      [25, "Roll-out"],
    ],
    ctaLabel: null,
    ctaUrl: null,
    public: true,
    description: null,
  };

  it("groups the transcript under chapters and splits paragraphs at pauses", () => {
    const sections = transcriptSections(base.captions!, base.chapters!);
    expect(sections.map((s) => s.title)).toEqual(["Intro", "Roll-out"]);
    expect(sections[0]!.paragraphs).toEqual([
      { at: 0, text: "Hi, I'm Ada. Today: the rollout plan." },
      { at: 9, text: "First, the pilot team." },
    ]);
    expect(transcriptSections(base.captions!, [])).toHaveLength(1);
  });

  it("formats durations", () => {
    expect(isoDuration(212.4)).toBe("PT3M32S");
    expect(isoDuration(3600)).toBe("PT1H");
    expect(isoDuration(0)).toBe("PT0S");
  });

  it("builds VideoObject data with key moments and safe JSON", () => {
    const ld = videoJsonLd(base, "https://videos.example.com", "Acme");
    expect(ld).toMatchObject({
      "@type": "VideoObject",
      duration: "PT3M32S",
      embedUrl: `https://videos.example.com/v/${base.id}/embed`,
      publisher: { name: "Acme" },
      description: expect.stringContaining("Hi, I'm Ada."),
    });
    expect(ld.hasPart?.[1]).toMatchObject({ name: "Roll-out", startOffset: 25, endOffset: 212 });
    expect(jsonLdText({ t: "</script><b>" })).toBe('{"t":"\\u003c/script>\\u003cb>"}');
    expect(embedCode({ ...base, captions: null }, "https://x.test", null).full).not.toContain("Transcript");
  });
});
