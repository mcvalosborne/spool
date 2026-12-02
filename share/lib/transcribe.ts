import { createHmac, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { after } from "next/server";
import { z } from "zod";
import { autoTagIfEnabled, decryptKey, encryptKey } from "./ai";
import { query } from "./db";
import { env } from "./env";
import { storage, videoKey } from "./storage";
import { localPath } from "./storage/local";
import { getVideo, patchVideoSchema, updateVideo, type Video } from "./videos";

/**
 * Transcripts made on the server with the owner's own AssemblyAI or OpenAI key, for videos that
 * arrive without one (browser recordings). Separate from the AI tagging key: Claude reads text
 * but can't hear audio.
 *
 * AssemblyAI fetches the video from a presigned link and works in the background; it calls the
 * webhook when done, and the dashboard and the hourly cron also check. OpenAI takes the file in
 * the request, up to 25 MB, and answers straight away.
 */

export const TRANSCRIBERS = ["assemblyai", "openai"] as const;
export type Transcriber = (typeof TRANSCRIBERS)[number];

export const TRANSCRIBER_LABEL: Record<Transcriber, string> = {
  assemblyai: "AssemblyAI",
  openai: "OpenAI",
};

/** OpenAI's upload limit for speech to text. */
export const OPENAI_MAX_BYTES = 25 * 1024 * 1024;

const stored = z.object({
  provider: z.enum(TRANSCRIBERS).default("assemblyai"),
  /** AssemblyAI keeps EU data in the EU when asked to. */
  region: z.enum(["us", "eu"]).default("us"),
  keyEnc: z.string().max(2000).default(""),
  keyHint: z.string().max(8).default(""),
  /** Transcribe browser recordings as soon as they upload. */
  auto: z.boolean().default(true),
});
type Stored = z.infer<typeof stored>;

export interface TranscriptionSettings {
  provider: Transcriber;
  region: "us" | "eu";
  hasKey: boolean;
  keyHint: string;
  auto: boolean;
}

export const transcriptionPatchSchema = z.strictObject({
  provider: z.enum(TRANSCRIBERS).optional(),
  region: z.enum(["us", "eu"]).optional(),
  /** A new key; "" removes the saved one. */
  apiKey: z.string().trim().max(500).optional(),
  auto: z.boolean().optional(),
});

/** Thrown with a message the owner can act on. */
export class TranscribeError extends Error {}

async function readStored(): Promise<Stored> {
  const rows = await query<{ value: unknown }>(
    `select value from settings where key = 'transcription'`,
  );
  const raw = rows[0]?.value;
  const parsed = stored.safeParse(
    typeof raw === "string" ? JSON.parse(raw) : (raw ?? {}),
  );
  return parsed.success ? parsed.data : stored.parse({});
}

async function writeSetting(key: string, value: unknown): Promise<void> {
  await query(
    `insert into settings (key, value) values ($1, $2::text::jsonb)
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [key, JSON.stringify(value)],
  );
}

const view = (s: Stored): TranscriptionSettings => ({
  provider: s.provider,
  region: s.region,
  hasKey: !!s.keyEnc,
  keyHint: s.keyHint,
  auto: s.auto,
});

export async function getTranscriptionSettings(): Promise<TranscriptionSettings> {
  return view(await readStored());
}

export async function updateTranscriptionSettings(
  patch: z.infer<typeof transcriptionPatchSchema>,
): Promise<TranscriptionSettings> {
  const cur = await readStored();
  const next: Stored = { ...cur };
  if (patch.provider && patch.provider !== cur.provider) {
    // A key belongs to one provider.
    next.provider = patch.provider;
    next.keyEnc = "";
    next.keyHint = "";
  }
  if (patch.region) next.region = patch.region;
  if (patch.apiKey !== undefined) {
    next.keyEnc = patch.apiKey ? encryptKey(patch.apiKey) : "";
    next.keyHint = patch.apiKey ? patch.apiKey.slice(-4) : "";
  }
  if (patch.auto !== undefined) next.auto = patch.auto;
  await writeSetting("transcription", next);
  return view(next);
}

// ---- jobs waiting on AssemblyAI ----

const jobSchema = z.record(
  z.string(),
  z.object({
    provider: z.literal("assemblyai"),
    region: z.enum(["us", "eu"]),
    id: z.string(),
    startedAt: z.string(),
  }),
);
type Jobs = z.infer<typeof jobSchema>;

async function readJobs(): Promise<Jobs> {
  const rows = await query<{ value: unknown }>(
    `select value from settings where key = 'transcription_jobs'`,
  );
  const raw = rows[0]?.value;
  const parsed = jobSchema.safeParse(
    typeof raw === "string" ? JSON.parse(raw) : (raw ?? {}),
  );
  return parsed.success ? parsed.data : {};
}

async function setJob(
  videoId: string,
  job: Jobs[string] | null,
): Promise<void> {
  const jobs = await readJobs();
  if (job) jobs[videoId] = job;
  else delete jobs[videoId];
  await writeSetting("transcription_jobs", jobs);
}

export async function isTranscribing(videoId: string): Promise<boolean> {
  return !!(await readJobs())[videoId];
}

// ---- helpers ----

const aaiBase = (region: "us" | "eu") =>
  region === "eu"
    ? "https://api.eu.assemblyai.com"
    : "https://api.assemblyai.com";

/** Secret AssemblyAI sends back with the webhook, so only it can finish a job. */
export function webhookSecret(): string {
  return createHmac("sha256", env().sessionSecret)
    .update("spool-transcription-webhook-v1")
    .digest("base64url");
}

export function webhookAllowed(value: string | null): boolean {
  const want = Buffer.from(webhookSecret());
  const got = Buffer.from(value ?? "");
  return got.length === want.length && timingSafeEqual(got, want);
}

async function apiKey(s: Stored): Promise<string> {
  if (!s.keyEnc)
    throw new TranscribeError(
      "Add a transcription key in Settings → Transcripts first.",
    );
  const key = decryptKey(s.keyEnc);
  if (!key)
    throw new TranscribeError(
      "The saved transcription key can't be read any more. Enter it again in Settings.",
    );
  return key;
}

async function errorText(res: Response, who: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as {
    error?: string | { message?: string };
  } | null;
  const detail =
    typeof body?.error === "string" ? body.error : body?.error?.message;
  if (res.status === 401)
    return `${who} rejected the key. Check it in Settings → Transcripts.`;
  return `${who} couldn't transcribe this video${detail ? `: ${detail}` : ` (error ${res.status})`}.`;
}

/** Caption lines: [start, end, text] in seconds. Long sentences are split so each line stays readable. */
export function toCaptions(
  lines: Array<{ start: number; end: number; text: string }>,
): [number, number, string][] {
  const out: [number, number, string][] = [];
  for (const l of lines) {
    const text = l.text.replace(/\s+/g, " ").trim();
    if (!text) continue;
    const words = text.split(" ");
    const parts = Math.max(1, Math.ceil(words.length / 18));
    const span = Math.max(0, l.end - l.start);
    for (let i = 0; i < parts; i++) {
      const chunk = words
        .slice(
          Math.round((i * words.length) / parts),
          Math.round(((i + 1) * words.length) / parts),
        )
        .join(" ");
      if (!chunk) continue;
      const a = l.start + (span * i) / parts;
      const b = l.start + (span * (i + 1)) / parts;
      out.push([
        Math.round(a * 100) / 100,
        Math.round(b * 100) / 100,
        chunk.slice(0, 300),
      ]);
    }
  }
  return out.slice(0, 5_000);
}

/** Save the transcript and, if the owner turned it on, tag the video with their AI key. */
async function saveCaptions(
  video: Video,
  captions: [number, number, string][],
): Promise<void> {
  if (captions.length === 0)
    throw new TranscribeError("No speech was found in this video.");
  const parsed = patchVideoSchema.parse({ captions });
  await updateVideo(video.id, parsed);
  try {
    after(() => autoTagIfEnabled(video.id));
  } catch {
    void autoTagIfEnabled(video.id);
  }
}

async function videoBytes(video: Video): Promise<Blob> {
  const key = videoKey(video.id, video.contentType);
  const url = await (
    await storage()
  ).presignDownload(key, { expiresSec: 900, contentType: video.contentType });
  if (url) {
    const res = await fetch(url);
    if (!res.ok)
      throw new TranscribeError(
        "Spool couldn't read the video file from storage.",
      );
    return new Blob([await res.arrayBuffer()], { type: video.contentType });
  }
  return new Blob([new Uint8Array(await readFile(localPath(key)))], {
    type: video.contentType,
  });
}

// ---- starting and finishing ----

export type TranscribeStatus = { status: "done" } | { status: "processing" };

/** Start (AssemblyAI) or make (OpenAI) a transcript for a video that has none. */
export async function startTranscript(
  videoId: string,
): Promise<TranscribeStatus> {
  const s = await readStored();
  const key = await apiKey(s);
  const video = await getVideo(videoId);
  if (!video || video.status !== "ready")
    throw new TranscribeError("No such video.");
  if (video.captions?.length)
    throw new TranscribeError("This video already has a transcript.");
  if (await isTranscribing(videoId)) return { status: "processing" };

  if (s.provider === "openai") {
    if (video.sizeBytes > OPENAI_MAX_BYTES) {
      throw new TranscribeError(
        `OpenAI takes files up to 25 MB and this video is ${Math.round(video.sizeBytes / 1e6)} MB. Use an AssemblyAI key for longer videos.`,
      );
    }
    const form = new FormData();
    form.append(
      "file",
      await videoBytes(video),
      `video.${video.contentType === "video/webm" ? "webm" : "mp4"}`,
    );
    form.append("model", "whisper-1");
    form.append("response_format", "verbose_json");
    form.append("timestamp_granularities[]", "segment");
    const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: form,
    });
    if (!res.ok) throw new TranscribeError(await errorText(res, "OpenAI"));
    const body = (await res.json()) as {
      segments?: Array<{ start: number; end: number; text: string }>;
    };
    await saveCaptions(video, toCaptions(body.segments ?? []));
    return { status: "done" };
  }

  // AssemblyAI: give it a link to the file, or upload the bytes when storage is this server's own disk.
  const base = aaiBase(s.region);
  const store = await storage();
  let audioUrl = await store.presignDownload(
    videoKey(video.id, video.contentType),
    {
      expiresSec: 6 * 3600,
      contentType: video.contentType,
    },
  );
  if (!audioUrl) {
    const up = await fetch(`${base}/v2/upload`, {
      method: "POST",
      headers: {
        Authorization: key,
        "Content-Type": "application/octet-stream",
      },
      body: await videoBytes(video),
    });
    if (!up.ok) throw new TranscribeError(await errorText(up, "AssemblyAI"));
    audioUrl = ((await up.json()) as { upload_url: string }).upload_url;
  }
  const site = env().publicBaseUrl;
  const res = await fetch(`${base}/v2/transcript`, {
    method: "POST",
    headers: { Authorization: key, "Content-Type": "application/json" },
    body: JSON.stringify({
      audio_url: audioUrl,
      language_detection: true,
      // Only a public https site can be called back; others are finished by checking.
      ...(site?.startsWith("https://")
        ? {
            webhook_url: `${site}/api/transcribe/webhook`,
            webhook_auth_header_name: "X-Spool-Webhook",
            webhook_auth_header_value: webhookSecret(),
          }
        : {}),
    }),
  });
  if (!res.ok) throw new TranscribeError(await errorText(res, "AssemblyAI"));
  const job = (await res.json()) as { id: string };
  await setJob(videoId, {
    provider: "assemblyai",
    region: s.region,
    id: job.id,
    startedAt: new Date().toISOString(),
  });
  return { status: "processing" };
}

/** Check a running AssemblyAI job; when it's done, save the transcript. */
export async function checkTranscript(
  videoId: string,
): Promise<TranscribeStatus | { status: "none" }> {
  const job = (await readJobs())[videoId];
  if (!job) {
    const video = await getVideo(videoId);
    return video?.captions?.length ? { status: "done" } : { status: "none" };
  }
  const key = await apiKey(await readStored());
  const base = aaiBase(job.region);
  const res = await fetch(`${base}/v2/transcript/${job.id}`, {
    headers: { Authorization: key },
  });
  if (!res.ok) throw new TranscribeError(await errorText(res, "AssemblyAI"));
  const body = (await res.json()) as { status: string; error?: string };
  if (body.status === "error") {
    await setJob(videoId, null);
    throw new TranscribeError(
      `AssemblyAI couldn't transcribe this video: ${body.error ?? "unknown error"}.`,
    );
  }
  if (body.status !== "completed") return { status: "processing" };

  const sent = await fetch(`${base}/v2/transcript/${job.id}/sentences`, {
    headers: { Authorization: key },
  });
  if (!sent.ok) throw new TranscribeError(await errorText(sent, "AssemblyAI"));
  const { sentences = [] } = (await sent.json()) as {
    sentences?: Array<{ start: number; end: number; text: string }>;
  };
  await setJob(videoId, null);
  const video = await getVideo(videoId);
  if (!video) return { status: "none" };
  if (!video.captions?.length) {
    await saveCaptions(
      video,
      toCaptions(
        sentences.map((x) => ({
          start: x.start / 1000,
          end: x.end / 1000,
          text: x.text,
        })),
      ),
    );
  }
  return { status: "done" };
}

/** AssemblyAI's callback names its own job id; find the video it belongs to. */
export async function videoForJob(jobId: string): Promise<string | null> {
  const jobs = await readJobs();
  return Object.entries(jobs).find(([, j]) => j.id === jobId)?.[0] ?? null;
}

/** Finish any jobs still waiting (the webhook can't reach a private site). Run by the hourly cron. */
export async function finishPendingTranscripts(): Promise<number> {
  let done = 0;
  for (const videoId of Object.keys(await readJobs())) {
    try {
      if ((await checkTranscript(videoId)).status === "done") done++;
    } catch (e) {
      console.error(
        `[spool] transcript ${videoId}:`,
        e instanceof Error ? e.message : e,
      );
    }
  }
  return done;
}

/** After a browser recording uploads: transcribe it if a key is saved and automatic is on. Never throws. */
export async function autoTranscribeIfEnabled(videoId: string): Promise<void> {
  try {
    const s = await readStored();
    if (!s.auto || !s.keyEnc) return;
    await startTranscript(videoId);
  } catch (e) {
    console.error(
      `[spool] auto-transcribe ${videoId}:`,
      e instanceof Error ? e.message : e,
    );
  }
}
