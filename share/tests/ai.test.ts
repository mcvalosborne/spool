import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as aiGet, POST as aiPost } from "@/app/api/owner/ai/route";
import { POST as aiTagRoute } from "@/app/api/owner/videos/[id]/ai-tag/route";
import { POST as postTag } from "@/app/api/owner/tags/route";
import { PATCH as patchVideo } from "@/app/api/v1/videos/[id]/route";
import { buildPrompt, decryptKey, encryptKey, parseResult, providerCall } from "@/lib/ai";
import { query } from "@/lib/db";
import { listSnippets, listTags } from "@/lib/tags";
import { getVideo } from "@/lib/videos";
import { ownerCookie } from "@/lib/session";
import { ctx, readyVideo, req, TOKEN } from "./helpers";

const owner = () => ownerCookie().split(";")[0]!;
const CAPTIONS = [
  [0, 4, "Welcome to the demo."],
  [5, 9, "The price is twenty dollars a seat."],
  [10, 14, "Our competitor charges more."],
];

async function setAi(body: Record<string, unknown>) {
  const res = await aiPost(req("POST", "/api/owner/ai", { cookie: owner(), json: body }), ctx({}));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function tag(name: string) {
  const res = await postTag(req("POST", "/api/owner/tags", { cookie: owner(), json: { name } }), ctx({}));
  return (await res.json()) as { id: string; name: string };
}

afterEach(() => vi.restoreAllMocks());

describe("AI settings", () => {
  it("needs the owner", async () => {
    expect((await aiGet(req("GET", "/api/owner/ai", { headers: { "sec-fetch-site": "same-origin" } }), ctx({}))).status).toBe(401);
  });

  it("encrypts the key and never returns it", async () => {
    const enc = encryptKey("sk-ant-secret-1234");
    expect(enc).not.toContain("secret");
    expect(decryptKey(enc)).toBe("sk-ant-secret-1234");
    expect(decryptKey(enc.slice(0, -2) + "xx")).toBeNull();

    const saved = await setAi({ provider: "anthropic", model: "claude-sonnet-5-5", apiKey: "sk-ant-secret-1234" });
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual({ provider: "anthropic", model: "claude-sonnet-5-5", hasKey: true, keyHint: "1234", autoTag: false, capUsd: 5, capTokens: 2_000_000 });
    const raw = await query<{ value: unknown }>(`select value from settings where key = 'ai'`);
    expect(JSON.stringify(raw[0]!.value)).not.toContain("secret");
    const got = await aiGet(req("GET", "/api/owner/ai", { cookie: owner(), headers: { "sec-fetch-site": "same-origin" } }), ctx({}));
    expect(JSON.stringify(await got.json())).not.toContain("secret");
  });

  it("drops the key when the provider changes, and checks Claude model names", async () => {
    await setAi({ provider: "anthropic", apiKey: "sk-ant-x-9999" });
    const switched = await setAi({ provider: "openai", model: "some-model" });
    expect(switched.body).toMatchObject({ provider: "openai", hasKey: false, model: "some-model" });
    await setAi({ provider: "anthropic" });
    expect((await setAi({ model: "gpt-whatever" })).status).toBe(400);
    expect((await setAi({ model: "bad model!" })).status).toBe(400);
  });
});

describe("AI tagging", () => {
  it("reads JSON from a fenced reply and fills missing fields", () => {
    const r = parseResult('Here you go:\n```json\n{"moments":[{"tag":"Price","start_sec":"5","end_sec":9}]}\n```');
    expect(r.moments[0]).toMatchObject({ tag: "Price", start_sec: 5, end_sec: 9, quote: "", confidence: 0.5 });
    expect(() => parseResult("no json here")).toThrow();
  });

  it("puts tags, existing moments and timed lines in the prompt", async () => {
    const v = await readyVideo({ durationSec: 20, patch: { captions: CAPTIONS } });
    const p = buildPrompt((await getVideo(v.id))!, [{ id: "a", name: "Price", description: "cost" } as never], []);
    expect(p).toContain("- Price: cost");
    expect(p).toContain("[5.0-9.0] The price is twenty dollars a seat.");
    expect(p).toContain("Already tagged (tag start-end):\n(none)");
  });

  it("stores valid moments as AI suggestions and drops unknown tags, bad times and repeats", async () => {
    await setAi({ provider: "anthropic", model: "claude-opus-5-5", apiKey: "sk-ant-test-0000" });
    const v = await readyVideo({ durationSec: 20, patch: { captions: CAPTIONS } });
    const price = await tag(`Price ${Math.random().toString(36).slice(2, 6)}`);
    const spy = vi.spyOn(providerCall, "run").mockResolvedValue(
      JSON.stringify({
        moments: [
          { tag: price.name.toUpperCase(), start_sec: 5, end_sec: 9, quote: "The price is twenty dollars a seat.", note: "cost", confidence: 0.9 },
          { tag: price.name, start_sec: 5.5, end_sec: 8.5, quote: "dup", note: "", confidence: 0.4 },
          { tag: "Nonexistent", start_sec: 10, end_sec: 14, quote: "x", note: "", confidence: 0.5 },
          { tag: price.name, start_sec: 50, end_sec: 60, quote: "x", note: "", confidence: 0.5 },
        ],
      }),
    );
    const res = await aiTagRoute(req("POST", `/api/owner/videos/${v.id}/ai-tag`, { cookie: owner(), json: {} }), ctx({ id: v.id }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ added: 1, skipped: 3, proposed: 0 });
    expect(spy).toHaveBeenCalledOnce();
    const moments = await listSnippets({ videoId: v.id });
    expect(moments).toHaveLength(1);
    expect(moments[0]).toMatchObject({ source: "ai", status: "suggested", startSec: 5, endSec: 9, note: "cost" });

    // Running again doesn't repeat what's there.
    spy.mockResolvedValue(JSON.stringify({ moments: [{ tag: price.name, start_sec: 5, end_sec: 9, quote: "", note: "", confidence: 1 }] }));
    const again = await aiTagRoute(req("POST", `/api/owner/videos/${v.id}/ai-tag`, { cookie: owner(), json: {} }), ctx({ id: v.id }));
    expect(await again.json()).toEqual({ added: 0, skipped: 1, proposed: 0 });
  });

  it("explains what's missing instead of calling the provider", async () => {
    const spy = vi.spyOn(providerCall, "run");
    await setAi({ provider: "anthropic", apiKey: "" });
    const v = await readyVideo({ durationSec: 20, patch: { captions: CAPTIONS } });
    const res = await aiTagRoute(req("POST", `/api/owner/videos/${v.id}/ai-tag`, { cookie: owner(), json: {} }), ctx({ id: v.id }));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toContain("API key");
    expect(spy).not.toHaveBeenCalled();
  });

  it("tags a video once when captions arrive and automatic tagging is on", async () => {
    await setAi({ provider: "anthropic", model: "claude-opus-5-5", apiKey: "sk-ant-test-0000" });
    await setAi({ autoTag: true });
    if ((await listTags()).length === 0) await tag("Price auto");
    const name = (await listTags())[0]!.name;
    const spy = vi.spyOn(providerCall, "run").mockResolvedValue(
      JSON.stringify({ moments: [{ tag: name, start_sec: 5, end_sec: 9, quote: "", note: "", confidence: 0.8 }] }),
    );
    const v = await readyVideo({ durationSec: 20 });
    await patchVideo(req("PATCH", `/api/v1/videos/${v.id}`, { bearer: TOKEN(), json: { captions: CAPTIONS } }), ctx({ id: v.id }));
    await vi.waitFor(async () => expect(await listSnippets({ videoId: v.id })).toHaveLength(1), { timeout: 3000 });
    // A second caption update doesn't run it again.
    await patchVideo(req("PATCH", `/api/v1/videos/${v.id}`, { bearer: TOKEN(), json: { captions: CAPTIONS } }), ctx({ id: v.id }));
    await new Promise((r) => setTimeout(r, 200));
    expect(spy).toHaveBeenCalledOnce();
    await setAi({ autoTag: false, apiKey: "" });
  });
});

import { GET as v1Tags } from "@/app/api/v1/tags/route";
import { POST as v1Suggest } from "@/app/api/v1/videos/[id]/suggestions/route";

describe("on-Mac suggestions", () => {
  it("lists tags for the Mac and says whether the site tags by itself", async () => {
    expect((await v1Tags(req("GET", "/api/v1/tags"), ctx({}))).status).toBe(401);
    await setAi({ autoTag: false });
    const t = await tag(`Mac ${Math.random().toString(36).slice(2, 6)}`);
    const res = await v1Tags(req("GET", "/api/v1/tags", { bearer: TOKEN() }), ctx({}));
    const body = (await res.json()) as { tags: { id: string; name: string }[]; serverTagging: boolean };
    expect(body.serverTagging).toBe(false);
    expect(body.tags.some((x) => x.id === t.id)).toBe(true);
  });

  it("stores Mac suggestions once per video and drops unknown tags", async () => {
    const t = await tag(`Mac2 ${Math.random().toString(36).slice(2, 6)}`);
    const v = await readyVideo({ durationSec: 20, patch: { captions: CAPTIONS } });
    const send = (moments: unknown[]) =>
      v1Suggest(req("POST", `/api/v1/videos/${v.id}/suggestions`, { bearer: TOKEN(), json: { moments } }), ctx({ id: v.id }));
    const first = await send([
      { tagId: t.id, startSec: 5, endSec: 9 },
      { tagId: "nope12345678", startSec: 10, endSec: 14 },
    ]);
    expect(await first.json()).toEqual({ added: 1, skipped: 1, alreadyTagged: false, proposed: 0 });
    const moments = await listSnippets({ videoId: v.id });
    expect(moments[0]).toMatchObject({ source: "ai", status: "suggested", quote: "The price is twenty dollars a seat.", note: "Suggested on your Mac" });
    const second = await send([{ tagId: t.id, startSec: 10, endSec: 14 }]);
    expect(await second.json()).toMatchObject({ added: 0, alreadyTagged: true });
  });
});

import { POST as proposalRoute } from "@/app/api/owner/proposals/[id]/route";
import { POST as themesRoute } from "@/app/api/owner/themes/route";
import { listProposals } from "@/lib/proposals";
import { findTagByName } from "@/lib/tags";

describe("suggested tags", () => {
  it("records new tags the AI proposes while tagging, and adds or dismisses them", async () => {
    await setAi({ provider: "anthropic", model: "claude-opus-5-5", apiKey: "sk-ant-test-0000" });
    const v = await readyVideo({ durationSec: 20, patch: { captions: CAPTIONS } });
    const name = `Competitors ${Math.random().toString(36).slice(2, 6)}`;
    vi.spyOn(providerCall, "run").mockResolvedValue(
      JSON.stringify({ moments: [], new_tags: [{ name, description: "Rival products" }, { name: "x", description: "too short" }] }),
    );
    const res = await aiTagRoute(req("POST", `/api/owner/videos/${v.id}/ai-tag`, { cookie: owner(), json: {} }), ctx({ id: v.id }));
    expect(await res.json()).toMatchObject({ added: 0, proposed: 1 });
    const p = (await listProposals()).find((x) => x.name === name)!;
    expect(p).toMatchObject({ description: "Rival products", videos: [v.id], source: "ai" });

    vi.spyOn(providerCall, "run").mockResolvedValue(JSON.stringify({ moments: [], new_tags: [] }));
    const added = await proposalRoute(req("POST", `/api/owner/proposals/${p.id}`, { cookie: owner(), json: { action: "add" } }), ctx({ id: p.id }));
    expect(await added.json()).toMatchObject({ tag: { name }, tagging: true });
    expect(await findTagByName(name)).not.toBeNull();
    expect((await listProposals()).some((x) => x.id === p.id)).toBe(false);
    await setAi({ apiKey: "" });
  });

  it("merges Mac topics into proposals and skips names that are already tags", async () => {
    const existing = await tag(`Exists ${Math.random().toString(36).slice(2, 6)}`);
    const v = await readyVideo({ durationSec: 20, patch: { captions: CAPTIONS } });
    const fresh = `Launch ${Math.random().toString(36).slice(2, 6)}`;
    const res = await v1Suggest(
      req("POST", `/api/v1/videos/${v.id}/suggestions`, {
        bearer: TOKEN(),
        json: { moments: [], topics: [{ name: fresh, description: "rollout" }, { name: existing.name }] },
      }),
      ctx({ id: v.id }),
    );
    expect(await res.json()).toMatchObject({ proposed: 1 });
    const p = (await listProposals()).find((x) => x.name === fresh)!;
    expect(p.source).toBe("mac");
    const dismissed = await proposalRoute(req("POST", `/api/owner/proposals/${p.id}`, { cookie: owner(), json: { action: "dismiss" } }), ctx({ id: p.id }));
    expect(dismissed.status).toBe(200);
    expect((await listProposals()).some((x) => x.id === p.id)).toBe(false);
  });

  it("finds themes across videos with the owner's key", async () => {
    await setAi({ provider: "anthropic", model: "claude-opus-5-5", apiKey: "sk-ant-test-0000" });
    const v = await readyVideo({ durationSec: 20, patch: { captions: CAPTIONS } });
    const theme = `Seat pricing ${Math.random().toString(36).slice(2, 6)}`;
    const spy = vi.spyOn(providerCall, "run").mockResolvedValue(
      JSON.stringify({ themes: [{ name: theme, description: "per-seat cost", video_ids: [v.id, "not-a-video"] }] }),
    );
    const res = await themesRoute(req("POST", "/api/owner/themes", { cookie: owner(), json: {} }), ctx({}));
    expect(res.status).toBe(200);
    expect(spy.mock.calls[0]![1]).toContain(`Video ${v.id}`);
    expect(await res.json()).toMatchObject({ proposed: 1 });
    expect((await listProposals()).find((x) => x.name === theme)!.videos).toEqual([v.id]);
    await setAi({ apiKey: "" });
  });
});

import { costOf, estimatePerHour, usageSummary } from "@/lib/ai-usage";

describe("AI usage and the monthly limit", () => {
  it("prices Claude runs and estimates an hour of video", () => {
    expect(costOf({ model: "claude-opus-5-5", inputTokens: 1_000_000, outputTokens: 100_000 })).toBeCloseTo(6);
    expect(costOf({ model: "gpt-something", inputTokens: 1000, outputTokens: 1000 })).toBeNull();
    expect(estimatePerHour("claude-opus-5-5")).toBeCloseTo(0.18);
    expect(estimatePerHour("claude-sonnet-5-5")).toBeCloseTo(0.09);
    expect(estimatePerHour("claude-haiku-5-5")!).toBeLessThan(0.01);
  });

  it("records each run's real tokens and cost, and stops at the monthly limit", async () => {
    await query(`delete from ai_runs`);
    await setAi({ provider: "anthropic", model: "claude-opus-5-5", apiKey: "sk-ant-test-0000", capUsd: 0.5 });
    const v = await readyVideo({ durationSec: 1800, patch: { captions: CAPTIONS } });
    vi.spyOn(providerCall, "run").mockImplementation(async (_s, _p, _j, meter) => {
      meter?.({ model: "claude-opus-5-5", inputTokens: 50_000, outputTokens: 10_000 });
      return JSON.stringify({ moments: [], new_tags: [] });
    });
    const tagOnce = () => aiTagRoute(req("POST", `/api/owner/videos/${v.id}/ai-tag`, { cookie: owner(), json: {} }), ctx({ id: v.id }));
    expect((await tagOnce()).status).toBe(200);
    const usage = await usageSummary("claude-opus-5-5");
    expect(usage.monthRuns).toBe(1);
    expect(usage.monthTokens).toBe(60_000);
    expect(usage.monthCost).toBeCloseTo(0.4);
    expect(usage.perHour).toBeCloseTo(0.8); // $0.40 for half an hour
    expect(usage.lastRun).toMatchObject({ inputTokens: 50_000, outputTokens: 10_000 });

    expect((await tagOnce()).status).toBe(200); // $0.80 now, over the $0.50 limit
    const blocked = await tagOnce();
    expect(blocked.status).toBe(400);
    expect(((await blocked.json()) as { message: string }).message).toContain("limit of $0.50");

    await setAi({ capUsd: null });
    expect((await tagOnce()).status).toBe(200);
    await setAi({ apiKey: "", capUsd: 5 });
  });
});
