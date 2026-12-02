import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as checkRoute, POST as startRoute } from "@/app/api/owner/videos/[id]/transcribe/route";
import { POST as settingsRoute } from "@/app/api/owner/transcription/route";
import { POST as webhookRoute } from "@/app/api/transcribe/webhook/route";
import { query } from "@/lib/db";
import { ownerCookie } from "@/lib/session";
import { getTranscriptionSettings, isTranscribing, toCaptions, webhookSecret } from "@/lib/transcribe";
import { getVideo } from "@/lib/videos";
import { ctx, readyVideo, req } from "./helpers";

const owner = () => ownerCookie().split(";")[0]!;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function useKey(provider: "assemblyai" | "openai") {
  const res = await settingsRoute(req("POST", "/api/owner/transcription", { cookie: owner(), json: { provider, apiKey: "secret-key-1234" } }), ctx({}));
  expect(res.status).toBe(200);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("transcription settings", () => {
  it("stores the key encrypted and never returns it", async () => {
    await useKey("assemblyai");
    const s = await getTranscriptionSettings();
    expect(s).toMatchObject({ provider: "assemblyai", hasKey: true, keyHint: "1234" });
    expect(JSON.stringify(s)).not.toContain("secret-key");
    const raw = await query<{ value: unknown }>(`select value from settings where key = 'transcription'`);
    expect(JSON.stringify(raw[0]?.value)).not.toContain("secret-key");
  });

  it("drops the key when the service changes", async () => {
    await useKey("assemblyai");
    await settingsRoute(req("POST", "/api/owner/transcription", { cookie: owner(), json: { provider: "openai" } }), ctx({}));
    expect((await getTranscriptionSettings()).hasKey).toBe(false);
  });

  it("needs the owner", async () => {
    const res = await settingsRoute(req("POST", "/api/owner/transcription", { json: { apiKey: "x" } }), ctx({}));
    expect(res.status).toBe(401);
  });
});

describe("caption lines", () => {
  it("splits long sentences and drops empty ones", () => {
    const words = Array.from({ length: 30 }, (_, i) => `w${i}`).join(" ");
    const out = toCaptions([
      { start: 0, end: 10, text: words },
      { start: 10, end: 12, text: "   " },
      { start: 12, end: 14, text: "Short one." },
    ]);
    expect(out).toHaveLength(3);
    expect(out[0]![0]).toBe(0);
    expect(out[1]![1]).toBe(10);
    expect(out[2]).toEqual([12, 14, "Short one."]);
  });
});

describe("OpenAI", () => {
  it("transcribes a small video straight away", async () => {
    await useKey("openai");
    const v = await readyVideo({ title: "Browser take" });
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      expect(String(url)).toBe("https://api.openai.com/v1/audio/transcriptions");
      return json({ segments: [{ start: 0, end: 2.5, text: " Hello there." }, { start: 2.5, end: 5, text: "This is pricing." }] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const res = await startRoute(req("POST", `/api/owner/videos/${v.id}/transcribe`, { cookie: owner(), json: {} }), ctx({ id: v.id }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "done" });
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer secret-key-1234");
    expect((await getVideo(v.id))?.captions).toEqual([
      [0, 2.5, "Hello there."],
      [2.5, 5, "This is pricing."],
    ]);

    const again = await startRoute(req("POST", `/api/owner/videos/${v.id}/transcribe`, { cookie: owner(), json: {} }), ctx({ id: v.id }));
    expect(again.status).toBe(400);
  });

  it("refuses a file over 25 MB with a pointer to AssemblyAI", async () => {
    await useKey("openai");
    const v = await readyVideo({ title: "Long one" });
    await query(`update videos set size_bytes = $2 where id = $1`, [v.id, 40 * 1024 * 1024]);
    vi.stubGlobal("fetch", vi.fn());
    const res = await startRoute(req("POST", `/api/owner/videos/${v.id}/transcribe`, { cookie: owner(), json: {} }), ctx({ id: v.id }));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toContain("AssemblyAI");
  });
});

describe("AssemblyAI", () => {
  it("uploads, waits, then saves sentences as captions", async () => {
    await useKey("assemblyai");
    const v = await readyVideo({ title: "Long demo" });
    let status = "processing";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        expect((init?.headers as Record<string, string>).Authorization).toBe("secret-key-1234");
        if (u.endsWith("/v2/upload")) return json({ upload_url: "https://cdn.assemblyai.test/abc" });
        if (u.endsWith("/v2/transcript") && init?.method === "POST") {
          expect(JSON.parse(String(init.body)).audio_url).toBe("https://cdn.assemblyai.test/abc");
          return json({ id: "tr_1", status: "queued" });
        }
        if (u.endsWith("/v2/transcript/tr_1")) return json({ id: "tr_1", status });
        if (u.endsWith("/v2/transcript/tr_1/sentences")) return json({ sentences: [{ start: 0, end: 1800, text: "Welcome to the demo." }] });
        throw new Error(`unexpected ${u}`);
      }),
    );

    const started = await startRoute(req("POST", `/api/owner/videos/${v.id}/transcribe`, { cookie: owner(), json: {} }), ctx({ id: v.id }));
    expect(await started.json()).toEqual({ status: "processing" });
    expect(await isTranscribing(v.id)).toBe(true);

    const waiting = await checkRoute(req("GET", `/api/owner/videos/${v.id}/transcribe`, { cookie: owner(), headers: { "sec-fetch-site": "same-origin" } }), ctx({ id: v.id }));
    expect(await waiting.json()).toEqual({ status: "processing" });

    status = "completed";
    const bad = await webhookRoute(req("POST", "/api/transcribe/webhook", { origin: false, json: { transcript_id: "tr_1", status } }), ctx({}));
    expect(bad.status).toBe(401);
    const hook = await webhookRoute(
      req("POST", "/api/transcribe/webhook", { origin: false, headers: { "x-spool-webhook": webhookSecret() }, json: { transcript_id: "tr_1", status } }),
      ctx({}),
    );
    expect(await hook.json()).toEqual({ status: "done" });
    expect(await isTranscribing(v.id)).toBe(false);
    expect((await getVideo(v.id))?.captions).toEqual([[0, 1.8, "Welcome to the demo."]]);
  });

  it("reports an AssemblyAI failure and clears the job", async () => {
    await useKey("assemblyai");
    const v = await readyVideo({ title: "Silent" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        if (u.endsWith("/v2/upload")) return json({ upload_url: "https://cdn.assemblyai.test/x" });
        if (u.endsWith("/v2/transcript") && init?.method === "POST") return json({ id: "tr_2" });
        return json({ id: "tr_2", status: "error", error: "no spoken audio" });
      }),
    );
    await startRoute(req("POST", `/api/owner/videos/${v.id}/transcribe`, { cookie: owner(), json: {} }), ctx({ id: v.id }));
    const res = await checkRoute(req("GET", `/api/owner/videos/${v.id}/transcribe`, { cookie: owner(), headers: { "sec-fetch-site": "same-origin" } }), ctx({ id: v.id }));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toContain("no spoken audio");
    expect(await isTranscribing(v.id)).toBe(false);
  });
});
