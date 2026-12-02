import { z } from "zod";
import { query, toIso } from "./db";
import { hashPassword } from "./crypto";
import { env } from "./env";
import { randomId } from "./ids";
import { posterKey, storage, VIDEO_CONTENT_TYPES, videoKey } from "./storage";

export interface Video {
  id: string;
  title: string;
  /** Folder name set in the Mac app's library, or null when the video isn't in one. */
  folder: string | null;
  status: "pending" | "ready";
  durationSec: number;
  width: number;
  height: number;
  sizeBytes: number;
  contentType: string;
  hasPoster: boolean;
  passwordHash: string | null;
  expiresAt: string | null;
  requireEmail: boolean;
  allowComments: boolean;
  allowDownload: boolean;
  revoked: boolean;
  createdAt: string;
  /** [start, end, text] on the finished video's clock. */
  captions: Caption[] | null;
  /** The owner sees them as a transcript; viewers get no CC button. */
  captionsHidden: boolean;
  /** [at, title], sorted by time. */
  chapters: Chapter[] | null;
  ctaLabel: string | null;
  ctaUrl: string | null;
  /** The owner chose to make it public (see isPublic for when that takes effect). */
  public: boolean;
  /** Short summary for search results and embeds. */
  description: string | null;
}

export type Caption = [number, number, string];
export type Chapter = [number, string];

export interface VideoStats {
  views: number;
  uniqueViewers: number;
  /** 0..1, mean share of the video each viewing session watched */
  avgPercentWatched: number;
  /** 0..1, share of sessions that watched at least 90% */
  completionRate: number;
  comments: number;
  /** Viewing sessions that pressed the call-to-action button. */
  ctaClicks: number;
}

/** Folder names: one line, trimmed, at most 80 characters. Empty means no folder. */
export const folderField = z
  .string()
  .max(200)
  .transform((s) => s.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || null)
  .nullable();

const oneLine = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();

const seconds = z.number().min(0).max(86_400);

/** Up to 5,000 cues, each a short line or two. Sorted by start on the way in. */
const captionsField = z
  .array(z.tuple([seconds, seconds, z.string().max(300)]))
  .max(5_000)
  .transform((list) =>
    list
      .map(([a, b, t]): Caption => [a, Math.max(a, b), oneLine(t)])
      .filter(([, , t]) => t.length > 0)
      .sort((x, y) => x[0] - y[0]),
  )
  .nullable();

const chaptersField = z
  .array(z.tuple([seconds, z.string().max(200)]))
  .max(200)
  .transform((list) =>
    list
      .map(([at, t]): Chapter => [at, oneLine(t).slice(0, 120)])
      .filter(([, t]) => t.length > 0)
      .sort((x, y) => x[0] - y[0]),
  )
  .nullable();

/** Only http(s) links, so a button can never run script. */
const ctaUrlField = z
  .string()
  .trim()
  .max(2000)
  .refine((u) => {
    if (u === "") return true;
    try {
      const url = new URL(u);
      return url.protocol === "https:" || url.protocol === "http:";
    } catch {
      return false;
    }
  }, "Use a full web address starting with https://")
  .transform((u) => u || null)
  .nullable();

const descriptionField = z
  .string()
  .max(1000)
  .transform((s) => oneLine(s).slice(0, 300) || null)
  .nullable();

const ctaLabelField = z
  .string()
  .max(200)
  .transform((s) => oneLine(s).slice(0, 40) || null)
  .nullable();

export type LinkStatus = "processing" | "revoked" | "expired" | "active";

export const createVideoSchema = z.strictObject({
  title: z.string().trim().min(1).max(200),
  durationSec: z.number().positive().max(86_400),
  width: z.number().int().min(1).max(16_384),
  height: z.number().int().min(1).max(16_384),
  sizeBytes: z.number().int().positive(),
  contentType: z.enum(VIDEO_CONTENT_TYPES),
  hasPoster: z.boolean(),
  folder: folderField.optional(),
});
export type CreateVideoInput = z.infer<typeof createVideoSchema>;

export const patchVideoSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(200),
    password: z.string().min(1).max(200).nullable(),
    expiresAt: z.iso.datetime({ offset: true }).nullable(),
    requireEmail: z.boolean(),
    allowComments: z.boolean(),
    allowDownload: z.boolean(),
    revoked: z.boolean(),
    folder: folderField,
    captions: captionsField,
    captionsHidden: z.boolean(),
    chapters: chaptersField,
    ctaLabel: ctaLabelField,
    ctaUrl: ctaUrlField,
    public: z.boolean(),
    description: descriptionField,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: "Provide at least one field to change." });
export type PatchVideoInput = z.infer<typeof patchVideoSchema>;

type VideoRow = Record<string, unknown>;

function mapVideo(r: VideoRow): Video {
  return {
    id: String(r.id),
    title: String(r.title),
    folder: typeof r.folder === "string" && r.folder ? r.folder : null,
    status: r.status === "ready" ? "ready" : "pending",
    durationSec: Number(r.duration_sec),
    width: Number(r.width),
    height: Number(r.height),
    sizeBytes: Number(r.size_bytes),
    contentType: String(r.content_type),
    hasPoster: r.has_poster === true,
    passwordHash: (r.password_hash as string | null) ?? null,
    expiresAt: toIso(r.expires_at),
    requireEmail: r.require_email === true,
    allowComments: r.allow_comments === true,
    allowDownload: r.allow_download === true,
    revoked: r.revoked === true,
    createdAt: toIso(r.created_at) ?? new Date(0).toISOString(),
    captions: jsonList<Caption>(r.captions),
    captionsHidden: r.captions_hidden === true,
    chapters: jsonList<Chapter>(r.chapters),
    ctaLabel: typeof r.cta_label === "string" && r.cta_label ? r.cta_label : null,
    ctaUrl: typeof r.cta_url === "string" && r.cta_url ? r.cta_url : null,
    public: r.public === true,
    description: typeof r.description === "string" && r.description ? r.description : null,
  };
}

function jsonList<T>(value: unknown): T[] | null {
  const parsed = typeof value === "string" ? safeParse(value) : value;
  return Array.isArray(parsed) && parsed.length > 0 ? (parsed as T[]) : null;
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Viewers get a CC button only when captions exist and the owner hasn't kept them to the dashboard. */
export const hasViewerCaptions = (video: Video) => !!video.captions && !video.captionsHidden;

/** The button shows only when both halves are set. */
export const callToAction = (video: Video) =>
  video.ctaLabel && video.ctaUrl ? { label: video.ctaLabel, url: video.ctaUrl } : null;

function mapStats(r: VideoRow): VideoStats {
  const views = Number(r.views ?? 0);
  return {
    views,
    uniqueViewers: Number(r.unique_viewers ?? 0),
    avgPercentWatched: Number(r.avg_completion ?? 0),
    completionRate: views > 0 ? Number(r.completed ?? 0) / views : 0,
    comments: Number(r.comment_count ?? 0),
    ctaClicks: Number(r.cta_clicks ?? 0),
  };
}

export function linkStatus(video: Video, now = Date.now()): LinkStatus {
  if (video.status !== "ready") return "processing";
  if (video.revoked) return "revoked";
  if (video.expiresAt && new Date(video.expiresAt).getTime() <= now) return "expired";
  return "active";
}

export const isAvailable = (video: Video, now = Date.now()) => linkStatus(video, now) === "active";
export const isGated = (video: Video) => !!video.passwordHash || video.requireEmail;
export const shareUrl = (base: string, id: string) => `${base}/v/${id}`;
export const embedUrl = (base: string, id: string) => `${base}/v/${id}/embed`;

/**
 * Public in effect: the owner switched it on, the link is open, and nothing gates it.
 * Only then is the page indexable, listed in the sitemap and shown with its transcript.
 */
export const isPublic = (video: Video, now = Date.now()) => video.public && isAvailable(video, now) && !isGated(video);

/** Embeddable: open and ungated. Public or not, anyone with the link can already watch it. */
export const isEmbeddable = (video: Video, now = Date.now()) => isAvailable(video, now) && !isGated(video);

/** What the owner API and dashboard expose. Never includes the password hash. */
export function toApiVideo(video: Video, stats: VideoStats, base: string) {
  return {
    id: video.id,
    shareUrl: shareUrl(base, video.id),
    title: video.title,
    folder: video.folder,
    status: video.status,
    linkStatus: linkStatus(video),
    durationSec: video.durationSec,
    width: video.width,
    height: video.height,
    sizeBytes: video.sizeBytes,
    contentType: video.contentType,
    hasPoster: video.hasPoster,
    hasPassword: !!video.passwordHash,
    expiresAt: video.expiresAt,
    requireEmail: video.requireEmail,
    allowComments: video.allowComments,
    allowDownload: video.allowDownload,
    revoked: video.revoked,
    createdAt: video.createdAt,
    captionCount: video.captions?.length ?? 0,
    captionsHidden: video.captionsHidden,
    chapters: video.chapters ?? [],
    ctaLabel: video.ctaLabel,
    ctaUrl: video.ctaUrl,
    public: video.public,
    /** True when the video is actually indexable right now (public, open, no gate). */
    publicActive: isPublic(video),
    description: video.description,
    embedUrl: isEmbeddable(video) ? embedUrl(base, video.id) : null,
    stats,
  };
}

export async function createVideo(input: CreateVideoInput): Promise<Video> {
  const id = randomId(22);
  const rows = await query<VideoRow>(
    `insert into videos (id, title, duration_sec, width, height, size_bytes, content_type, has_poster, folder)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning *`,
    [
      id,
      input.title,
      input.durationSec,
      input.width,
      input.height,
      input.sizeBytes,
      input.contentType,
      input.hasPoster,
      input.folder ?? null,
    ],
  );
  return mapVideo(rows[0]!);
}

export async function getVideo(id: string): Promise<Video | null> {
  const rows = await query<VideoRow>(`select * from videos where id = $1`, [id]);
  return rows[0] ? mapVideo(rows[0]) : null;
}

/** A session that only pressed the button under the video, without playing, isn't a view. */
const VIEWED = `not (cta_clicked and watched_sec = 0 and max_position_sec = 0 and not ended)`;

const WITH_STATS = `
  select v.*,
         coalesce(s.views, 0)::int            as views,
         coalesce(s.unique_viewers, 0)::int   as unique_viewers,
         coalesce(s.avg_completion, 0)::float8 as avg_completion,
         coalesce(s.completed, 0)::int        as completed,
         coalesce(c.n, 0)::int                as comment_count,
         coalesce(s.cta_clicks, 0)::int       as cta_clicks
    from videos v
    left join (
      select video_id,
             count(*) filter (where ${VIEWED}) as views,
             count(distinct coalesce(viewer_email, ip_hash)) filter (where ${VIEWED}) as unique_viewers,
             avg(completion) filter (where ${VIEWED}) as avg_completion,
             count(*) filter (where completion >= 0.9) as completed,
             count(*) filter (where cta_clicked) as cta_clicks
        from view_sessions group by video_id
    ) s on s.video_id = v.id
    left join (
      select video_id, count(*) as n from comments where kind = 'comment' group by video_id
    ) c on c.video_id = v.id`;

export async function listVideosWithStats(): Promise<Array<{ video: Video; stats: VideoStats }>> {
  const rows = await query<VideoRow>(`${WITH_STATS} order by v.created_at desc, v.id`);
  return rows.map((r) => ({ video: mapVideo(r), stats: mapStats(r) }));
}

export async function getVideoWithStats(id: string): Promise<{ video: Video; stats: VideoStats } | null> {
  const rows = await query<VideoRow>(`${WITH_STATS} where v.id = $1`, [id]);
  return rows[0] ? { video: mapVideo(rows[0]), stats: mapStats(rows[0]) } : null;
}

/** Every ready video, newest first, with captions and chapters (for transcript search). */
export async function listReadyVideos(): Promise<Video[]> {
  const rows = await query<VideoRow>(`select * from videos where status = 'ready' order by created_at desc, id`);
  return rows.map(mapVideo);
}

/** Videos that are public in effect, newest first (for the sitemap and the brand front page). */
export async function listPublicVideos(limit = 500): Promise<Video[]> {
  const rows = await query<VideoRow>(
    `select * from videos
      where public and status = 'ready' and not revoked and password_hash is null and not require_email
        and (expires_at is null or expires_at > now())
      order by created_at desc limit $1`,
    [limit],
  );
  return rows.map(mapVideo);
}

export async function updateVideo(id: string, patch: PatchVideoInput): Promise<Video | null> {
  const sets: string[] = [];
  const params: unknown[] = [];
  const set = (column: string, value: unknown, cast = "") => {
    params.push(value);
    sets.push(`${column} = $${params.length}${cast}`);
  };
  if (patch.title !== undefined) set("title", patch.title);
  if (patch.password !== undefined) set("password_hash", patch.password === null ? null : await hashPassword(patch.password));
  if (patch.expiresAt !== undefined) set("expires_at", patch.expiresAt, "::timestamptz");
  if (patch.requireEmail !== undefined) set("require_email", patch.requireEmail);
  if (patch.allowComments !== undefined) set("allow_comments", patch.allowComments);
  if (patch.allowDownload !== undefined) set("allow_download", patch.allowDownload);
  if (patch.revoked !== undefined) set("revoked", patch.revoked);
  if (patch.folder !== undefined) set("folder", patch.folder);
  if (patch.captions !== undefined) set("captions", patch.captions && JSON.stringify(patch.captions), "::text::jsonb");
  if (patch.captionsHidden !== undefined) set("captions_hidden", patch.captionsHidden);
  if (patch.chapters !== undefined) set("chapters", patch.chapters && JSON.stringify(patch.chapters), "::text::jsonb");
  if (patch.ctaLabel !== undefined) set("cta_label", patch.ctaLabel);
  if (patch.ctaUrl !== undefined) set("cta_url", patch.ctaUrl);
  if (patch.public !== undefined) set("public", patch.public);
  if (patch.description !== undefined) set("description", patch.description);
  if (sets.length === 0) return getVideo(id);
  params.push(id);
  const rows = await query<VideoRow>(
    `update videos set ${sets.join(", ")}, updated_at = now() where id = $${params.length} returning *`,
    params,
  );
  return rows[0] ? mapVideo(rows[0]) : null;
}

/** Confirm the upload landed in storage, record its real size and open the link. */
export async function completeVideo(video: Video): Promise<Video | "missing_blob" | "too_large"> {
  const store = await storage();
  const size = await store.size(videoKey(video.id, video.contentType));
  if (size === null || size === 0) return "missing_blob";
  if (size > env().maxUploadBytes) return "too_large";
  const hasPoster = video.hasPoster ? (await store.size(posterKey(video.id))) !== null : false;
  const rows = await query<VideoRow>(
    `update videos set status = 'ready', size_bytes = $2, has_poster = $3, updated_at = now() where id = $1 returning *`,
    [video.id, size, hasPoster],
  );
  return mapVideo(rows[0]!);
}

export async function deleteVideo(video: Video): Promise<void> {
  const store = await storage();
  await store.remove([videoKey(video.id, video.contentType), posterKey(video.id)]);
  await query(`delete from videos where id = $1`, [video.id]);
}
