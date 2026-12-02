import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { query } from "./db";
import { addProposals, pendingProposalNames } from "./proposals";
import { monthSpend, recordRun, type Meter, type Usage } from "./ai-usage";
import { env } from "./env";
import { formatDuration } from "./format";
import {
  addSnippets,
  dedupeSnippets,
  listSnippets,
  listTags,
  type Snippet,
  type TagWithCounts,
} from "./tags";
import { getVideo, type Video } from "./videos";

/**
 * Bring-your-own-key AI tagging. The owner saves an API key for one provider; Spool sends a
 * video's transcript and the tag list to that provider and stores what comes back as
 * *suggested* moments for the owner to accept. The key is encrypted at rest with a key
 * derived from SESSION_SECRET and never sent back to the browser.
 */

export const PROVIDERS = ["anthropic", "openai", "xai", "google"] as const;
export type Provider = (typeof PROVIDERS)[number];

export const PROVIDER_LABEL: Record<Provider, string> = {
  anthropic: "Anthropic (Claude)",
  openai: "OpenAI",
  xai: "xAI (Grok)",
  google: "Google (Gemini)",
};

/** Claude models offered in the dashboard. Other providers take a model name typed by the owner. */
export const CLAUDE_MODELS = [
  "claude-opus-5-5",
  "claude-sonnet-5-5",
  "claude-haiku-5-5",
] as const;
export const DEFAULT_CLAUDE_MODEL = "claude-opus-5-5";

/** Models that accept the server-side refusal fallback ("default" routing). */
const FALLBACK_MODELS = new Set([
  "claude-fable-5-2",
  "claude-fable-5-1",
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-sonnet-5-5",
]);

/** OpenAI-compatible chat endpoints for the non-Claude providers. */
const CHAT_ENDPOINT: Record<Exclude<Provider, "anthropic">, string> = {
  openai: "https://api.openai.com/v1/chat/completions",
  xai: "https://api.x.ai/v1/chat/completions",
  google:
    "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
};

const stored = z.object({
  provider: z.enum(PROVIDERS).default("anthropic"),
  model: z.string().max(100).default(""),
  keyEnc: z.string().max(2000).default(""),
  keyHint: z.string().max(8).default(""),
  autoTag: z.boolean().default(false),
  /** Monthly limit in dollars for Claude (known prices); null for none. */
  capUsd: z.number().nullable().default(5),
  /** Monthly limit in tokens for other providers; null for none. */
  capTokens: z.number().nullable().default(2_000_000),
});
type Stored = z.infer<typeof stored>;

/** What the dashboard sees. Never includes the key. */
export interface AiSettings {
  provider: Provider;
  model: string;
  hasKey: boolean;
  keyHint: string;
  autoTag: boolean;
  capUsd: number | null;
  capTokens: number | null;
}

export const aiPatchSchema = z.strictObject({
  provider: z.enum(PROVIDERS).optional(),
  model: z
    .string()
    .trim()
    .max(100)
    .regex(
      /^[A-Za-z0-9._:/-]*$/,
      "Model names use letters, numbers, dots, dashes and slashes.",
    )
    .optional(),
  /** A new key; "" removes the saved one. */
  apiKey: z.string().trim().max(500).optional(),
  autoTag: z.boolean().optional(),
  capUsd: z.number().min(0).max(10_000).nullable().optional(),
  capTokens: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
});

// ---- key encryption ----

function cipherKey(): Buffer {
  return Buffer.from(
    hkdfSync("sha256", env().sessionSecret, "spool", "ai-provider-key-v1", 32),
  );
}

export function encryptKey(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", cipherKey(), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [
    "v1",
    iv.toString("base64url"),
    c.getAuthTag().toString("base64url"),
    body.toString("base64url"),
  ].join(".");
}

/** null when the key can't be read (for example SESSION_SECRET changed): the owner re-enters it. */
export function decryptKey(enc: string): string | null {
  const [v, iv, tag, body] = enc.split(".");
  if (v !== "v1" || !iv || !tag || !body) return null;
  try {
    const d = createDecipheriv(
      "aes-256-gcm",
      cipherKey(),
      Buffer.from(iv, "base64url"),
    );
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([
      d.update(Buffer.from(body, "base64url")),
      d.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

// ---- settings ----

async function readStored(): Promise<Stored> {
  const rows = await query<{ value: unknown }>(
    `select value from settings where key = 'ai'`,
  );
  const raw = rows[0]?.value;
  const parsed = stored.safeParse(
    typeof raw === "string" ? JSON.parse(raw) : (raw ?? {}),
  );
  return parsed.success ? parsed.data : stored.parse({});
}

async function writeStored(value: Stored): Promise<void> {
  await query(
    `insert into settings (key, value) values ('ai', $1::text::jsonb)
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [JSON.stringify(value)],
  );
}

const view = (s: Stored): AiSettings => ({
  provider: s.provider,
  model: s.model || (s.provider === "anthropic" ? DEFAULT_CLAUDE_MODEL : ""),
  hasKey: !!s.keyEnc,
  keyHint: s.keyHint,
  autoTag: s.autoTag,
  capUsd: s.capUsd,
  capTokens: s.capTokens,
});

export async function getAiSettings(): Promise<AiSettings> {
  return view(await readStored());
}

export async function updateAiSettings(
  patch: z.infer<typeof aiPatchSchema>,
): Promise<AiSettings> {
  const cur = await readStored();
  const next: Stored = { ...cur };
  if (patch.provider && patch.provider !== cur.provider) {
    // A key belongs to one provider: switching drops it and the model name.
    next.provider = patch.provider;
    next.keyEnc = "";
    next.keyHint = "";
    next.model = "";
  }
  if (patch.model !== undefined) next.model = patch.model;
  if (patch.apiKey !== undefined) {
    next.keyEnc = patch.apiKey ? encryptKey(patch.apiKey) : "";
    next.keyHint = patch.apiKey ? patch.apiKey.slice(-4) : "";
  }
  if (patch.autoTag !== undefined) next.autoTag = patch.autoTag;
  if (patch.capUsd !== undefined) next.capUsd = patch.capUsd;
  if (patch.capTokens !== undefined) next.capTokens = patch.capTokens;
  if (
    next.provider === "anthropic" &&
    next.model &&
    !CLAUDE_MODELS.includes(next.model as (typeof CLAUDE_MODELS)[number])
  ) {
    throw new AiError("Pick one of the listed Claude models.");
  }
  await writeStored(next);
  return view(next);
}

/** Thrown with a message the owner can act on. */
export class AiError extends Error {}

// ---- the request ----

const momentSchema = z.object({
  tag: z.string(),
  start_sec: z.number(),
  end_sec: z.number(),
  quote: z.string(),
  note: z.string(),
  confidence: z.number(),
});
export const resultSchema = z.object({
  moments: z.array(momentSchema),
  new_tags: z.array(z.object({ name: z.string(), description: z.string() })),
});
export type AiResult = z.infer<typeof resultSchema>;

const RESULT_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["moments", "new_tags"],
  properties: {
    new_tags: {
      type: "array",
      description: "Up to 3 new tags worth tracking that the owner's tags don't cover. Empty if none.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "description"],
        properties: {
          name: { type: "string", description: "1 to 3 words, e.g. 'Pricing'." },
          description: { type: "string", description: "One line on what counts as this tag." },
        },
      },
    },
    moments: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "tag",
          "start_sec",
          "end_sec",
          "quote",
          "note",
          "confidence",
        ],
        properties: {
          tag: {
            type: "string",
            description: "Exactly one of the tag names given.",
          },
          start_sec: {
            type: "number",
            description:
              "Start of the first transcript line of the moment, in seconds.",
          },
          end_sec: {
            type: "number",
            description:
              "End of the last transcript line of the moment, in seconds.",
          },
          quote: {
            type: "string",
            description: "The words spoken, copied from the transcript.",
          },
          note: {
            type: "string",
            description: "Why it fits the tag, in under 12 words.",
          },
          confidence: {
            type: "number",
            description: "0 to 1: how clearly it fits.",
          },
        },
      },
    },
  },
};

const MAX_MOMENTS = 40;

export const SYSTEM_PROMPT = `You tag moments in a video transcript for the video's owner, using the owner's own tags.

A moment is a contiguous run of transcript lines where something matching a tag's description is said. Use only the tag names you are given, spelled exactly, and follow each tag's description. A moment can be one line or several; start and end it on line boundaries, using the times shown for those lines. Copy the quote word for word from the transcript.

Tag only clear matches. Most lines match no tag, and a video may have no moments at all; an empty list is a good answer when nothing fits. Don't repeat a moment that is already tagged. At most ${MAX_MOMENTS} moments.

Also suggest up to 3 new tags in new_tags: recurring themes in this video worth tracking across videos (topics, questions, objections, product areas) that the owner's tags and waiting suggestions don't already cover (no rewordings or plurals of them). Give each a short name (1 to 3 words) and one line on what counts. Leave new_tags empty when nothing stands out. If the owner has no tags yet, leave moments empty and only suggest new tags.

Reply with JSON only: {"moments": [{"tag", "start_sec", "end_sec", "quote", "note", "confidence"}], "new_tags": [{"name", "description"}]}.`;

const TAG_JOB: AiJob = { system: SYSTEM_PROMPT, schema: RESULT_JSON_SCHEMA };

/** The user message: tags, any existing moments, then the transcript with line times. */
export function buildPrompt(
  video: Video,
  tags: TagWithCounts[],
  existing: Snippet[],
  /** Tag ideas already waiting for the owner: don't suggest them again in other words. */
  suggested: string[] = [],
): string {
  const tagLines = tags
    .map((t) => `- ${t.name}${t.description ? `: ${t.description}` : ""}`)
    .join("\n");
  const name = new Map(tags.map((t) => [t.id, t.name]));
  const done = existing.length
    ? existing
        .map(
          (s) =>
            `- ${name.get(s.tagId) ?? "?"} ${s.startSec.toFixed(1)}-${s.endSec.toFixed(1)}`,
        )
        .join("\n")
    : "(none)";
  const chapters = (video.chapters ?? [])
    .map(([at, title]) => `- ${formatDuration(at)} ${title}`)
    .join("\n");
  const lines = (video.captions ?? [])
    .map(([a, b, t]) => `[${a.toFixed(1)}-${b.toFixed(1)}] ${t}`)
    .join("\n");
  return [
    `Video: ${video.title}`,
    chapters ? `Chapters:\n${chapters}` : "",
    `Tags:\n${tagLines || "(none yet: suggest new tags only)"}`,
    suggested.length ? `Tag ideas already suggested (don't suggest these again or reword them):\n${suggested.map((n) => `- ${n}`).join("\n")}` : "",
    `Already tagged (tag start-end):\n${done}`,
    `Transcript (each line is [start-end seconds] words):\n${lines}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Pull the JSON object out of a reply, tolerating a code fence around it. */
export function parseResult(text: string): AiResult {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start)
    throw new AiError("The AI reply had no JSON in it.");
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new AiError("The AI reply wasn't valid JSON.");
  }
  // Be lenient about missing note/confidence from providers without schema enforcement.
  const loose = z
    .object({
      moments: z.array(
        z.object({
          tag: z.string(),
          start_sec: z.coerce.number(),
          end_sec: z.coerce.number(),
          quote: z.string().default(""),
          note: z.string().default(""),
          confidence: z.coerce.number().default(0.5),
        }),
      ).default([]),
      new_tags: z
        .array(z.object({ name: z.string(), description: z.string().default("") }))
        .default([]),
    })
    .safeParse(raw);
  if (!loose.success)
    throw new AiError("The AI reply wasn't in the expected shape.");
  return loose.data;
}

/** What one request asks for: its system prompt and the JSON shape of the reply. */
export interface AiJob {
  system: string;
  schema: Record<string, unknown>;
}

async function callClaude(
  apiKey: string,
  model: string,
  prompt: string,
  job: AiJob,
  meter?: Meter,
): Promise<string> {
  const client = new Anthropic({ apiKey, maxRetries: 2, timeout: 240_000 });
  const fallback = FALLBACK_MODELS.has(model);
  try {
    const response = await client.beta.messages.create({
      model,
      max_tokens: 16000,
      system: job.system,
      messages: [{ role: "user", content: prompt }],
      output_config: {
        effort: "medium",
        format: { type: "json_schema", schema: job.schema },
      },
      ...(fallback
        ? {
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default" as const,
          }
        : {}),
    });
    // Billed whether or not the reply is usable, so count it first.
    meter?.({
      model: response.model,
      inputTokens:
        response.usage.input_tokens +
        (response.usage.cache_read_input_tokens ?? 0) +
        (response.usage.cache_creation_input_tokens ?? 0),
      outputTokens: response.usage.output_tokens,
    });
    if (response.stop_reason === "refusal")
      throw new AiError("Claude declined to tag this transcript.");
    if (response.stop_reason === "max_tokens")
      throw new AiError("The AI reply was cut off. Try again.");
    const text = response.content
      .flatMap((b) => (b.type === "text" ? [b.text] : []))
      .join("");
    return text;
  } catch (e) {
    if (e instanceof AiError) throw e;
    if (e instanceof Anthropic.AuthenticationError)
      throw new AiError("Anthropic refused the API key. Check it in Settings.");
    if (e instanceof Anthropic.PermissionDeniedError)
      throw new AiError("This API key can't use that model.");
    if (e instanceof Anthropic.NotFoundError)
      throw new AiError("Anthropic doesn't recognise that model.");
    if (e instanceof Anthropic.RateLimitError)
      throw new AiError("Anthropic rate limit hit. Try again in a minute.");
    if (e instanceof Anthropic.BadRequestError)
      throw new AiError(
        `Anthropic rejected the request: ${e.message.slice(0, 200)}`,
      );
    if (e instanceof Anthropic.APIError)
      throw new AiError(`Anthropic error ${e.status ?? ""}. Try again later.`);
    throw e;
  }
}

async function callChat(
  provider: Exclude<Provider, "anthropic">,
  apiKey: string,
  model: string,
  prompt: string,
  job: AiJob,
  meter?: Meter,
): Promise<string> {
  const res = await fetch(CHAT_ENDPOINT[provider], {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: job.system },
        { role: "user", content: prompt },
      ],
      response_format: { type: "json_object" },
    }),
    signal: AbortSignal.timeout(240_000),
  });
  if (res.status === 401 || res.status === 403)
    throw new AiError(
      `${PROVIDER_LABEL[provider]} refused the API key. Check it in Settings.`,
    );
  if (res.status === 404)
    throw new AiError(
      `${PROVIDER_LABEL[provider]} doesn't recognise the model "${model}".`,
    );
  if (res.status === 429)
    throw new AiError(
      `${PROVIDER_LABEL[provider]} rate limit or quota hit. Try again later.`,
    );
  if (!res.ok)
    throw new AiError(
      `${PROVIDER_LABEL[provider]} error ${res.status}. Check the model name.`,
    );
  const data = (await res.json()) as {
    model?: string;
    choices?: Array<{ message?: { content?: string | null } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  meter?.({
    model: data.model || model,
    inputTokens: data.usage?.prompt_tokens ?? 0,
    outputTokens: data.usage?.completion_tokens ?? 0,
  });
  const text = data.choices?.[0]?.message?.content;
  if (!text)
    throw new AiError(`${PROVIDER_LABEL[provider]} sent an empty reply.`);
  return text;
}

/** Send one prompt to the configured provider. Exported for tests (they swap it out). */
export const providerCall = {
  run: async (s: Stored, prompt: string, job: AiJob = TAG_JOB, meter?: Meter): Promise<string> => {
    const apiKey = decryptKey(s.keyEnc);
    if (!apiKey)
      throw new AiError(
        "The saved API key can't be read. Enter it again in Settings.",
      );
    if (s.provider === "anthropic")
      return callClaude(apiKey, s.model || DEFAULT_CLAUDE_MODEL, prompt, job, meter);
    if (!s.model) throw new AiError("Add the model name in Settings.");
    return callChat(s.provider, apiKey, s.model, prompt, job, meter);
  },
};

/** Stops before a request once this month's spend (Claude) or tokens (others) reach the owner's limit. */
export async function checkCap(s: Stored): Promise<void> {
  const spent = await monthSpend();
  if (s.provider === "anthropic") {
    if (s.capUsd !== null && spent.cost >= s.capUsd) {
      throw new AiError(
        "This month's AI limit of $" + s.capUsd.toFixed(2) + " is reached. Raise it in Settings → AI tagging to keep tagging.",
      );
    }
  } else if (s.capTokens !== null && spent.tokens >= s.capTokens) {
    throw new AiError(
      "This month's AI limit of " + s.capTokens.toLocaleString("en") + " tokens is reached. Raise it in Settings → AI tagging.",
    );
  }
}

/** One provider request with the cap checked first and its usage recorded after (even when it fails). */
async function meteredRun(
  s: Stored,
  prompt: string,
  job: AiJob,
  info: { kind: "tag" | "themes" | "test"; videoId?: string; videoSec?: number },
): Promise<string> {
  if (info.kind !== "test") await checkCap(s);
  let usage: Usage | null = null;
  try {
    return await providerCall.run(s, prompt, job, (u) => {
      usage = u;
    });
  } finally {
    if (usage) {
      await recordRun({ ...info, provider: s.provider, usage }).catch((e) =>
        console.error("[spool] recording AI usage failed:", e instanceof Error ? e.message : e),
      );
    }
  }
}

export interface TagRun {
  added: number;
  skipped: number;
  /** New tags proposed (shown on the Tags page). */
  proposed?: number;
}

/** Overlap of two spans as a share of the shorter one. */
const overlap = (a: [number, number], b: [number, number]) => {
  const inter = Math.min(a[1], b[1]) - Math.max(a[0], b[0]);
  return inter <= 0
    ? 0
    : inter / Math.max(0.1, Math.min(a[1] - a[0], b[1] - b[0]));
};

/** Ask the AI to tag one video. Moments are stored as suggestions. */
export async function tagVideoWithAi(videoId: string): Promise<TagRun> {
  const s = await readStored();
  if (!s.keyEnc)
    throw new AiError("Add an API key in Settings → AI tagging first.");
  const video = await getVideo(videoId);
  if (!video || video.status !== "ready") throw new AiError("No such video.");
  if (!video.captions?.length)
    throw new AiError("This video has no transcript to tag.");
  const tags = await listTags();
  const existing = await listSnippets({ videoId });

  const result = parseResult(
    await meteredRun(s, buildPrompt(video, tags, existing, await pendingProposalNames()), TAG_JOB, {
      kind: "tag",
      videoId,
      videoSec: video.durationSec,
    }),
  );
  const byName = new Map(tags.map((t) => [t.name.toLowerCase(), t.id]));
  const proposed = await addProposals(videoId, result.new_tags.slice(0, 3), "ai");
  const run = await storeSuggestions(
    video,
    result.moments.map((m) => ({
      tagId: byName.get(m.tag.trim().toLowerCase()) ?? "",
      startSec: m.start_sec,
      endSec: m.end_sec,
      quote: m.quote,
      note: m.note,
      confidence: m.confidence,
    })),
    existing,
  );
  return { ...run, proposed };
}

export interface SuggestionInput {
  /** "" when the AI named a tag that doesn't exist: dropped. */
  tagId: string;
  startSec: number;
  endSec: number;
  quote?: string;
  note?: string;
  confidence?: number;
}

/**
 * Store AI suggestions for one video: drop unknown tags, impossible times and repeats of a
 * moment already there, save the rest as suggested, and mark the video as AI-tagged.
 */
export async function storeSuggestions(video: Video, items: SuggestionInput[], existing?: Snippet[]): Promise<TagRun> {
  const known = new Set((await listTags()).map((t) => t.id));
  const have = existing ?? (await listSnippets({ videoId: video.id }));
  const taken = have.map((e) => ({ tagId: e.tagId, span: [e.startSec, e.endSec] as [number, number] }));
  const keep = [];
  let skipped = 0;
  for (const m of items.slice(0, MAX_MOMENTS)) {
    const start = Math.max(0, Math.min(m.startSec, m.endSec));
    const end = Math.min(video.durationSec, Math.max(m.startSec, m.endSec));
    const span: [number, number] = [start, end];
    if (!known.has(m.tagId) || !Number.isFinite(start) || !Number.isFinite(end) || end - start < 0.2 || start >= video.durationSec) {
      skipped++;
      continue;
    }
    if (taken.some((t) => t.tagId === m.tagId && overlap(t.span, span) > 0.5)) {
      skipped++;
      continue;
    }
    taken.push({ tagId: m.tagId, span });
    keep.push({
      tagId: m.tagId,
      startSec: start,
      endSec: end,
      quote: m.quote?.slice(0, 600) || undefined,
      note: m.note?.slice(0, 300) || undefined,
      confidence: m.confidence === undefined ? undefined : Math.max(0, Math.min(1, Number(m.confidence) || 0)),
      source: "ai" as const,
      status: "suggested" as const,
    });
  }
  const added = await addSnippets(video, keep);
  // Another run on this video may have saved the same moments while this one was waiting on the AI.
  const repeats = await dedupeSnippets(video.id);
  await query(`update videos set ai_tagged_at = now() where id = $1`, [video.id]);
  return { added: Math.max(0, added.length - repeats), skipped: skipped + repeats };
}

/** Whether automatic tagging with the owner's key is on (the Mac skips its own suggestions then). */
export async function serverAutoTags(): Promise<boolean> {
  const s = await readStored();
  return s.autoTag && !!s.keyEnc;
}

export async function alreadyAiTagged(videoId: string): Promise<boolean> {
  const rows = await query<{ ai_tagged_at: unknown }>(`select ai_tagged_at from videos where id = $1`, [videoId]);
  return !!rows[0]?.ai_tagged_at;
}

/**
 * Called when a video's captions arrive. Tags it once, in the background, if the owner turned on
 * automatic tagging. Failures are logged, never thrown: the upload has already succeeded.
 */
export async function autoTagIfEnabled(videoId: string): Promise<void> {
  try {
    const s = await readStored();
    if (!s.autoTag || !s.keyEnc) return;
    const rows = await query<{ ai_tagged_at: unknown }>(
      `select ai_tagged_at from videos where id = $1`,
      [videoId],
    );
    if (!rows[0] || rows[0].ai_tagged_at) return;
    const run = await tagVideoWithAi(videoId);
    console.log(
      `[spool] auto-tagged ${videoId}: ${run.added} suggested, ${run.skipped} skipped`,
    );
  } catch (e) {
    console.error(
      `[spool] auto-tag ${videoId} failed:`,
      e instanceof Error ? e.message : e,
    );
  }
}

/** A tiny call to check the key and model work, without a transcript. */
export async function testAi(): Promise<string> {
  const s = await readStored();
  if (!s.keyEnc) throw new AiError("Save an API key first.");
  const video = {
    title: "Key check",
    chapters: null,
    captions: [[0, 3, "This is a test of the tagging setup."]],
  } as unknown as Video;
  let used: Usage | null = null;
  const prompt = buildPrompt(video, [{ id: "t", name: "Test", description: "The words 'a test'" } as TagWithCounts], []);
  const reply = await providerCall.run(s, prompt, TAG_JOB, (u) => {
    used = u;
  });
  const cost = used ? await recordRun({ kind: "test", provider: s.provider, usage: used }) : null;
  parseResult(reply);
  const u = used as Usage | null;
  const spent = u
    ? ` It used ${u.inputTokens.toLocaleString("en")} tokens in and ${u.outputTokens.toLocaleString("en")} out${cost !== null ? ` (about $${cost.toFixed(4)})` : ""}.`
    : "";
  return `${PROVIDER_LABEL[s.provider]} answered with ${u?.model || s.model || DEFAULT_CLAUDE_MODEL}.${spent}`;
}


// ---- themes across videos ----

const THEMES_SYSTEM = `You read short excerpts from several video transcripts by the same person and suggest tags to track recurring themes across their videos: topics, questions people ask, objections, product areas, customer problems.

Suggest up to 8 tags. Each needs a short name (1 to 3 words), one line on what counts, and the ids of the videos where it comes up. Prefer themes that appear in more than one video. Don't repeat the owner's existing tags or suggestions already waiting, even in other words, and don't suggest two themes that mean the same thing.

Reply with JSON only: {"themes": [{"name", "description", "video_ids"}]}.`;

const THEMES_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["themes"],
  properties: {
    themes: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "description", "video_ids"],
        properties: {
          name: { type: "string" },
          description: { type: "string" },
          video_ids: { type: "array", items: { type: "string" } },
        },
      },
    },
  },
};

const EXCERPT_CHARS = 2500;
const THEME_VIDEOS = 15;

/** Ask the AI for themes across the latest transcribed videos. Stores them as proposals. */
export async function findThemes(): Promise<{ proposed: number; videos: number }> {
  const s = await readStored();
  if (!s.keyEnc) throw new AiError("Add an API key in Settings → AI tagging first.");
  const { listReadyVideos } = await import("./videos");
  const videos = (await listReadyVideos()).filter((v) => v.captions?.length).slice(0, THEME_VIDEOS);
  if (videos.length === 0) throw new AiError("None of your videos has a transcript yet.");
  const tags = await listTags();
  const prompt = [
    `Existing tags: ${tags.map((t) => t.name).join(", ") || "(none)"}`,
    `Already suggested, waiting for the owner (don't repeat or reword): ${(await pendingProposalNames()).join(", ") || "(none)"}`,
    ...videos.map((v) => {
      const text = (v.captions ?? []).map(([, , t]) => t).join(" ");
      return `Video ${v.id}: ${v.title}\n${text.slice(0, EXCERPT_CHARS)}`;
    }),
  ].join("\n\n");
  const raw = await meteredRun(s, prompt, { system: THEMES_SYSTEM, schema: THEMES_SCHEMA }, { kind: "themes" });
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    throw new AiError("The AI reply wasn't valid JSON.");
  }
  const shape = z
    .object({
      themes: z.array(
        z.object({
          name: z.string(),
          description: z.string().default(""),
          video_ids: z.array(z.string()).default([]),
        }),
      ),
    })
    .safeParse(parsed);
  if (!shape.success) throw new AiError("The AI reply wasn't in the expected shape.");
  const known = new Set(videos.map((v) => v.id));
  const proposed = await addProposals(
    null,
    shape.data.themes.slice(0, 8).map((t) => ({
      name: t.name,
      description: t.description,
      videos: t.video_ids.filter((id) => known.has(id)),
    })),
    "ai",
  );
  return { proposed, videos: videos.length };
}
