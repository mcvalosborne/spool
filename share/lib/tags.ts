import { z } from "zod";
import { query, toIso } from "./db";
import { randomId } from "./ids";
import type { Caption, Video } from "./videos";

/**
 * Tags are the owner's codebook (name, description, colour). Snippets mark a span of a video
 * with one tag. AI-made snippets start as "suggested" and count only once the owner accepts them.
 * Tags marked public show on public share pages; the rest never leave the dashboard and API.
 */

export interface Tag {
  id: string;
  name: string;
  description: string;
  color: string;
  public: boolean;
  createdAt: string;
}

export interface TagWithCounts extends Tag {
  accepted: number;
  suggested: number;
  videos: number;
}

export type SnippetStatus = "suggested" | "accepted";
export type SnippetSource = "human" | "ai";

export interface Snippet {
  id: string;
  videoId: string;
  tagId: string;
  startSec: number;
  endSec: number;
  quote: string;
  note: string | null;
  confidence: number | null;
  source: SnippetSource;
  status: SnippetStatus;
  createdAt: string;
}

export const TAG_COLORS = [
  "#ff6a3d",
  "#f5b941",
  "#4cc38a",
  "#3fb7d6",
  "#6e8bff",
  "#b07cff",
  "#f2639b",
  "#8b8f98",
] as const;

const oneLine = (s: string) =>
  s
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a colour like #3FB7D6.");

export const tagInputSchema = z.strictObject({
  name: z
    .string()
    .max(200)
    .transform((s) => oneLine(s).slice(0, 40))
    .refine((s) => s.length > 0, "Give the tag a name."),
  description: z
    .string()
    .max(1000)
    .transform((s) => oneLine(s).slice(0, 300))
    .optional(),
  color: hex.transform((s) => s.toLowerCase()).optional(),
  public: z.boolean().optional(),
});
export const tagPatchSchema = tagInputSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to change.");

const seconds = z.number().min(0).max(86_400);

export const snippetInputSchema = z.strictObject({
  tagId: z.string().min(1).max(40),
  startSec: seconds,
  endSec: seconds,
  quote: z.string().max(2000).optional(),
  note: z.string().max(1000).optional(),
  confidence: z.number().min(0).max(1).optional(),
  source: z.enum(["human", "ai"]).optional(),
  status: z.enum(["suggested", "accepted"]).optional(),
});
export type SnippetInput = z.infer<typeof snippetInputSchema>;

export const snippetPatchSchema = z
  .strictObject({
    tagId: z.string().min(1).max(40),
    startSec: seconds,
    endSec: seconds,
    note: z.string().max(1000).nullable(),
    status: z.enum(["suggested", "accepted"]),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to change.");

export const isTagId = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9A-Za-z]{12}$/.test(v);
export const isSnippetId = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9A-Za-z]{16}$/.test(v);

function mapTag(r: Record<string, unknown>): Tag {
  return {
    id: String(r.id),
    name: String(r.name),
    description: String(r.description ?? ""),
    color: String(r.color),
    public: r.public === true,
    createdAt: toIso(r.created_at)!,
  };
}

function mapSnippet(r: Record<string, unknown>): Snippet {
  return {
    id: String(r.id),
    videoId: String(r.video_id),
    tagId: String(r.tag_id),
    startSec: Number(r.start_sec),
    endSec: Number(r.end_sec),
    quote: String(r.quote ?? ""),
    note: r.note == null ? null : String(r.note),
    confidence: r.confidence == null ? null : Number(r.confidence),
    source: r.source === "ai" ? "ai" : "human",
    status: r.status === "suggested" ? "suggested" : "accepted",
    createdAt: toIso(r.created_at)!,
  };
}

/** Thrown for input the caller can fix; routes turn it into a 400. */
export class TagError extends Error {}

export async function listTags(): Promise<TagWithCounts[]> {
  const rows = await query<Record<string, unknown>>(
    `select t.*,
            coalesce(sum(case when s.status = 'accepted' then 1 else 0 end), 0)::int as accepted,
            coalesce(sum(case when s.status = 'suggested' then 1 else 0 end), 0)::int as suggested,
            count(distinct s.video_id)::int as videos
       from tags t left join tag_snippets s on s.tag_id = t.id
      group by t.id order by lower(t.name)`,
  );
  return rows.map((r) => ({
    ...mapTag(r),
    accepted: Number(r.accepted),
    suggested: Number(r.suggested),
    videos: Number(r.videos),
  }));
}

export async function getTag(id: string): Promise<Tag | null> {
  const rows = await query<Record<string, unknown>>(
    `select * from tags where id = $1`,
    [id],
  );
  return rows[0] ? mapTag(rows[0]) : null;
}

export async function findTagByName(name: string): Promise<Tag | null> {
  const rows = await query<Record<string, unknown>>(
    `select * from tags where lower(name) = lower($1)`,
    [oneLine(name)],
  );
  return rows[0] ? mapTag(rows[0]) : null;
}

export async function createTag(
  input: z.infer<typeof tagInputSchema>,
): Promise<Tag> {
  if (await findTagByName(input.name))
    throw new TagError(`There's already a tag called "${input.name}".`);
  const count =
    (await query<{ n: number }>(`select count(*)::int as n from tags`))[0]?.n ??
    0;
  if (count >= 200) throw new TagError("You can have up to 200 tags.");
  const rows = await query<Record<string, unknown>>(
    `insert into tags (id, name, description, color, public) values ($1, $2, $3, $4, $5) returning *`,
    [
      randomId(12),
      input.name,
      input.description ?? "",
      input.color ?? TAG_COLORS[count % TAG_COLORS.length],
      input.public ?? false,
    ],
  );
  return mapTag(rows[0]!);
}

export async function updateTag(
  id: string,
  patch: z.infer<typeof tagPatchSchema>,
): Promise<Tag | null> {
  if (patch.name) {
    const other = await findTagByName(patch.name);
    if (other && other.id !== id)
      throw new TagError(`There's already a tag called "${patch.name}".`);
  }
  const sets: string[] = [];
  const params: unknown[] = [id];
  for (const [col, val] of [
    ["name", patch.name],
    ["description", patch.description],
    ["color", patch.color],
    ["public", patch.public],
  ] as const) {
    if (val === undefined) continue;
    params.push(val);
    sets.push(`${col} = $${params.length}`);
  }
  const rows = await query<Record<string, unknown>>(
    `update tags set ${sets.join(", ")} where id = $1 returning *`,
    params,
  );
  return rows[0] ? mapTag(rows[0]) : null;
}

/** Deletes the tag and every snippet that uses it. */
export async function deleteTag(id: string): Promise<boolean> {
  return (
    (await query(`delete from tags where id = $1 returning id`, [id])).length >
    0
  );
}

/**
 * Fold one tag into another: its moments move across (dropping any that would repeat a moment
 * the other tag already has on the same lines), then the tag is deleted. Returns how many moved.
 */
export async function mergeTag(fromId: string, intoId: string): Promise<number | null> {
  if (fromId === intoId) throw new TagError("Pick a different tag to merge into.");
  const [from, into] = await Promise.all([getTag(fromId), getTag(intoId)]);
  if (!from || !into) return null;
  await query(
    `delete from tag_snippets f using tag_snippets i
      where f.tag_id = $1 and i.tag_id = $2 and f.video_id = i.video_id
        and abs(f.start_sec - i.start_sec) < 1 and abs(f.end_sec - i.end_sec) < 1`,
    [fromId, intoId],
  );
  const moved = await query<{ id: string }>(`update tag_snippets set tag_id = $2 where tag_id = $1 returning id`, [fromId, intoId]);
  if (!into.description && from.description) {
    await query(`update tags set description = $2 where id = $1`, [intoId, from.description]);
  }
  await deleteTag(fromId);
  return moved.length;
}

/** The caption text spoken between two times: the default quote for a snippet. */
export function quoteFor(
  captions: readonly Caption[] | null,
  start: number,
  end: number,
): string {
  if (!captions) return "";
  return oneLine(
    captions
      .filter(([s, e]) => e > start + 0.05 && s < end - 0.05)
      .map(([, , t]) => t)
      .join(" "),
  ).slice(0, 600);
}

/** Add snippets to one video. Times are clamped to the video; a missing quote is filled from the transcript. */
export async function addSnippets(
  video: Video,
  items: SnippetInput[],
): Promise<Snippet[]> {
  if (items.length === 0) return [];
  if (items.length > 200)
    throw new TagError("Add at most 200 moments at a time.");
  const tagIds = [...new Set(items.map((i) => i.tagId))];
  const known = await query<{ id: string }>(
    `select id from tags where id = any($1::text[])`,
    [tagIds],
  );
  const missing = tagIds.filter((id) => !known.some((k) => k.id === id));
  if (missing.length)
    throw new TagError(`Unknown tag id: ${missing.join(", ")}.`);
  const out: Snippet[] = [];
  for (const item of items) {
    const start = Math.min(item.startSec, video.durationSec);
    const end = Math.min(
      Math.max(item.endSec, start + 0.5),
      Math.max(video.durationSec, start + 0.5),
    );
    const quote = item.quote
      ? oneLine(item.quote).slice(0, 600)
      : quoteFor(video.captions, start, end);
    const rows = await query<Record<string, unknown>>(
      `insert into tag_snippets (id, video_id, tag_id, start_sec, end_sec, quote, note, confidence, source, status)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning *`,
      [
        randomId(16),
        video.id,
        item.tagId,
        start,
        end,
        quote,
        item.note ? oneLine(item.note).slice(0, 300) : null,
        item.confidence ?? null,
        item.source ?? "human",
        item.status ?? "accepted",
      ],
    );
    out.push(mapSnippet(rows[0]!));
  }
  return out;
}

export interface SnippetFilter {
  videoId?: string;
  tagId?: string;
  status?: SnippetStatus;
  limit?: number;
}

export async function listSnippets(f: SnippetFilter = {}): Promise<Snippet[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (f.videoId) {
    params.push(f.videoId);
    where.push(`video_id = $${params.length}`);
  }
  if (f.tagId) {
    params.push(f.tagId);
    where.push(`tag_id = $${params.length}`);
  }
  if (f.status) {
    params.push(f.status);
    where.push(`status = $${params.length}`);
  }
  params.push(Math.min(f.limit ?? 500, 2000));
  const rows = await query<Record<string, unknown>>(
    `select * from tag_snippets ${where.length ? `where ${where.join(" and ")}` : ""}
      order by video_id, start_sec limit $${params.length}::int`,
    params,
  );
  return rows.map(mapSnippet);
}

export async function updateSnippet(
  id: string,
  patch: z.infer<typeof snippetPatchSchema>,
): Promise<Snippet | null> {
  if (patch.tagId && !(await getTag(patch.tagId)))
    throw new TagError("Unknown tag id.");
  const current = (
    await query<Record<string, unknown>>(
      `select * from tag_snippets where id = $1`,
      [id],
    )
  )[0];
  if (!current) return null;
  const start = patch.startSec ?? Number(current.start_sec);
  const end = patch.endSec ?? Number(current.end_sec);
  if (end <= start) throw new TagError("The end must come after the start.");
  const rows = await query<Record<string, unknown>>(
    `update tag_snippets set tag_id = $2, start_sec = $3, end_sec = $4, note = $5, status = $6 where id = $1 returning *`,
    [
      id,
      patch.tagId ?? current.tag_id,
      start,
      end,
      patch.note === undefined
        ? current.note
        : patch.note
          ? oneLine(patch.note).slice(0, 300)
          : null,
      patch.status ?? current.status,
    ],
  );
  return rows[0] ? mapSnippet(rows[0]) : null;
}

export async function deleteSnippet(id: string): Promise<boolean> {
  return (
    (await query(`delete from tag_snippets where id = $1 returning id`, [id]))
      .length > 0
  );
}

/** Accepted snippet counts per video and tag, for the overview grid. */
/**
 * Remove moments that repeat another moment of the same tag on the same lines (more than half
 * overlapping). An accepted moment beats a suggestion; otherwise the oldest stays.
 * Safe to run at any time, and from runs happening at once: they all keep the same one.
 */
export async function dedupeSnippets(videoId?: string): Promise<number> {
  const rows = await query<{ id: string }>(
    `delete from tag_snippets s using tag_snippets k
      where s.video_id = k.video_id and s.tag_id = k.tag_id and s.id <> k.id
        and ((k.status = 'accepted' and s.status = 'suggested')
             or (k.status = s.status and (k.created_at < s.created_at or (k.created_at = s.created_at and k.id < s.id))))
        and least(s.end_sec, k.end_sec) - greatest(s.start_sec, k.start_sec)
            > 0.5 * greatest(0.1, least(s.end_sec - s.start_sec, k.end_sec - k.start_sec))
        ${videoId ? "and s.video_id = $1" : ""}
      returning s.id`,
    videoId ? [videoId] : [],
  );
  return rows.length;
}

/** Per video: accepted moments by tag, and how many suggestions wait for review. */
export async function libraryTagSummary(): Promise<Map<string, { tags: Array<{ tagId: string; count: number }>; toReview: number }>> {
  const rows = await query<{ video_id: string; tag_id: string; status: string; n: number }>(
    `select video_id, tag_id, status, count(*)::int as n from tag_snippets group by video_id, tag_id, status`,
  );
  const out = new Map<string, { tags: Array<{ tagId: string; count: number }>; toReview: number }>();
  for (const r of rows) {
    const entry = out.get(r.video_id) ?? { tags: [], toReview: 0 };
    if (r.status === "accepted") entry.tags.push({ tagId: r.tag_id, count: Number(r.n) });
    else entry.toReview += Number(r.n);
    out.set(r.video_id, entry);
  }
  for (const e of out.values()) e.tags.sort((a, b) => b.count - a.count);
  return out;
}

/** Per video and tag: accepted moments (`count`) and suggestions still to review (`pending`). */
export async function tagMatrix(): Promise<
  Array<{ videoId: string; tagId: string; count: number; pending: number }>
> {
  const rows = await query<{ video_id: string; tag_id: string; n: number; p: number }>(
    `select video_id, tag_id,
            count(*) filter (where status = 'accepted')::int as n,
            count(*) filter (where status = 'suggested')::int as p
       from tag_snippets group by video_id, tag_id`,
  );
  return rows.map((r) => ({
    videoId: r.video_id,
    tagId: r.tag_id,
    count: Number(r.n),
    pending: Number(r.p),
  }));
}

/** Public tags with an accepted snippet on this video: what a public share page may show. */
export async function publicTagsFor(
  videoId: string,
): Promise<Array<Tag & { moments: number[] }>> {
  const rows = await query<Record<string, unknown>>(
    `select t.*, array_agg(s.start_sec order by s.start_sec) as moments
       from tags t join tag_snippets s on s.tag_id = t.id
      where s.video_id = $1 and s.status = 'accepted' and t.public
      group by t.id order by lower(t.name)`,
    [videoId],
  );
  return rows.map((r) => ({
    ...mapTag(r),
    moments: (Array.isArray(r.moments) ? r.moments : []).map((m) =>
      Math.floor(Number(m)),
    ),
  }));
}
