import { z } from "zod";
import { fromJson, query, toIso, transaction } from "./db";
import { parseUserAgent } from "./ua";
import type { Video } from "./videos";

export type Range = [number, number];

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Union of watched ranges: clamp to [0, duration], drop empty ones, sort,
 * and join any that overlap or touch. The result is disjoint and ordered.
 */
export function mergeRanges(ranges: ReadonlyArray<readonly [number, number]>, durationSec: number): Range[] {
  const clean: Range[] = [];
  for (const [rawFrom, rawTo] of ranges) {
    if (!Number.isFinite(rawFrom) || !Number.isFinite(rawTo)) continue;
    const from = Math.min(Math.max(0, rawFrom), durationSec);
    const to = Math.min(Math.max(0, rawTo), durationSec);
    if (to - from > 0) clean.push([from, to]);
  }
  clean.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: Range[] = [];
  for (const [from, to] of clean) {
    const last = out[out.length - 1];
    if (last && from <= last[1] + 0.05) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out.map(([from, to]) => [round3(from), round3(to)]);
}

export function totalWatched(ranges: ReadonlyArray<readonly [number, number]>): number {
  return round3(ranges.reduce((sum, [from, to]) => sum + (to - from), 0));
}

/** Unique seconds watched as a share of the video, 0..1. */
export function completion(ranges: ReadonlyArray<readonly [number, number]>, durationSec: number): number {
  if (durationSec <= 0) return 0;
  return Math.min(1, totalWatched(mergeRanges(ranges, durationSec)) / durationSec);
}

/** Retention bucket width in seconds: about 100 buckets per video, never under 1 s. */
export const bucketSeconds = (durationSec: number) => Math.max(1, durationSec / 100);
export const bucketCount = (durationSec: number) => Math.max(1, Math.ceil(durationSec / bucketSeconds(durationSec) - 1e-9));

/** Buckets a session counts for: those where it watched at least half of the bucket. */
export function coveredBuckets(ranges: ReadonlyArray<readonly [number, number]>, durationSec: number): Set<number> {
  const size = bucketSeconds(durationSec);
  const count = bucketCount(durationSec);
  const covered = new Set<number>();
  const overlap = new Map<number, number>();
  for (const [from, to] of mergeRanges(ranges, durationSec)) {
    const first = Math.min(count - 1, Math.floor(from / size));
    const last = Math.min(count - 1, Math.floor((to - 1e-9) / size));
    for (let b = first; b <= last; b++) {
      const start = b * size;
      const end = Math.min(durationSec, start + size);
      const seen = Math.min(to, end) - Math.max(from, start);
      if (seen > 0) overlap.set(b, (overlap.get(b) ?? 0) + seen);
    }
  }
  for (const [b, seen] of overlap) {
    const length = Math.min(durationSec, (b + 1) * size) - b * size;
    if (seen >= length / 2 - 1e-6) covered.add(b);
  }
  return covered;
}

export const eventSchema = z.object({
  sessionId: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  /** "cta" is the call-to-action button being pressed. */
  type: z.enum(["start", "progress", "end", "cta"]),
  positionSec: z.number().min(0).max(200_000),
  watched: z.array(z.tuple([z.number().min(0).max(200_000), z.number().min(0).max(200_000)])).max(500),
  /** document.referrer from the viewer page; only its host is kept */
  referrer: z.string().max(2000).optional(),
});
export type EventInput = z.infer<typeof eventSchema>;

export interface EventContext {
  ipHash: string;
  email: string | null;
  emailVerified?: boolean;
  userAgent: string | null;
  country: string | null;
  city: string | null;
}

function hostOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).host.slice(0, 200) || null;
  } catch {
    return null;
  }
}

const MAX_NEW_SESSIONS_PER_IP_PER_DAY = 200;

/** Moments in one viewing session the owner can be told about. */
export type Milestone = "half" | "finished";

export type EventResult = { result: "ignored" } | { result: "recorded"; milestones: Milestone[] };

/** Upsert one viewing session and add any newly watched buckets to the retention histogram. */
export async function recordEvent(video: Video, input: EventInput, ctx: EventContext): Promise<EventResult> {
  const duration = video.durationSec;
  return transaction(async (q): Promise<EventResult> => {
    type Locked = { ranges: unknown; completion: number; ended: boolean };
    const lock = `select ranges, completion, ended from view_sessions where video_id = $1 and id = $2 for update`;
    let rows = await q<Locked>(lock, [video.id, input.sessionId]);
    if (!rows[0]) {
      const recent = await q<{ n: number }>(
        `select count(*)::int as n from view_sessions
          where video_id = $1 and ip_hash = $2 and first_seen > now() - interval '1 day'`,
        [video.id, ctx.ipHash],
      );
      if ((recent[0]?.n ?? 0) >= MAX_NEW_SESSIONS_PER_IP_PER_DAY) return { result: "ignored" };
      const ua = parseUserAgent(ctx.userAgent);
      await q(
        `insert into view_sessions
           (video_id, id, viewer_email, device, browser, os, country, city, referrer_host, ip_hash, email_verified)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::boolean)
         on conflict (video_id, id) do nothing`,
        [video.id, input.sessionId, ctx.email, ua.device, ua.browser, ua.os, ctx.country, ctx.city, hostOf(input.referrer), ctx.ipHash, !!ctx.email && ctx.emailVerified === true],
      );
      rows = await q<Locked>(lock, [video.id, input.sessionId]);
    }
    const before0 = Number(rows[0]?.completion ?? 0);
    const wasEnded = rows[0]?.ended === true;
    const previous = fromJson<Range[]>(rows[0]?.ranges, []);
    const merged = mergeRanges([...previous, ...input.watched], duration);
    const before = coveredBuckets(previous, duration);
    const fresh = [...coveredBuckets(merged, duration)].filter((b) => !before.has(b));
    if (fresh.length > 0) {
      await q(
        `insert into retention_buckets (video_id, bucket, sessions)
         select $1, value::int, 1 from jsonb_array_elements_text($2::text::jsonb)
         on conflict (video_id, bucket) do update set sessions = retention_buckets.sessions + 1`,
        [video.id, JSON.stringify(fresh)],
      );
    }
    const watched = Math.min(duration, totalWatched(merged));
    await q(
      `update view_sessions
          set last_seen = now(),
              max_position_sec = greatest(max_position_sec, $3::float8),
              watched_sec = $4::float8,
              completion = $5::float8,
              ranges = $6::text::jsonb,
              ended = ended or $7::boolean,
              cta_clicked = cta_clicked or $8::boolean
        where video_id = $1 and id = $2`,
      [
        video.id,
        input.sessionId,
        Math.min(duration, input.positionSec),
        watched,
        duration > 0 ? Math.min(1, watched / duration) : 0,
        JSON.stringify(merged),
        input.type === "end",
        input.type === "cta",
      ],
    );
    const after = duration > 0 ? Math.min(1, watched / duration) : 0;
    const milestones: Milestone[] = [];
    if (before0 < 0.5 && after >= 0.5) milestones.push("half");
    // Skipping to the end fires "end" too, so it only counts once most of it was watched.
    const endedNow = !wasEnded && input.type === "end" && after >= 0.5;
    if (before0 < 0.9 && (after >= 0.9 || endedNow)) milestones.push("finished");
    return { result: "recorded", milestones };
  });
}

export interface Retention {
  bucketSec: number;
  /** sessions that watched each bucket, in timeline order */
  buckets: number[];
  sessions: number;
}

export async function getRetention(video: Video): Promise<Retention> {
  const count = bucketCount(video.durationSec);
  const buckets = new Array<number>(count).fill(0);
  const rows = await query<{ bucket: number; sessions: number }>(
    `select bucket, sessions from retention_buckets where video_id = $1`,
    [video.id],
  );
  for (const r of rows) {
    const b = Number(r.bucket);
    if (b >= 0 && b < count) buckets[b] = Number(r.sessions);
  }
  const total = await query<{ n: number }>(`select count(*)::int as n from view_sessions where video_id = $1`, [video.id]);
  return { bucketSec: bucketSeconds(video.durationSec), buckets, sessions: total[0]?.n ?? 0 };
}

export interface ViewerRow {
  sessionId: string;
  firstSeen: string;
  lastSeen: string;
  email: string | null;
  emailVerified: boolean;
  country: string | null;
  city: string | null;
  device: string | null;
  browser: string | null;
  os: string | null;
  referrerHost: string | null;
  maxPositionSec: number;
  watchedSec: number;
  percentWatched: number;
  ended: boolean;
  ctaClicked: boolean;
}

export async function listViewers(videoId: string, limit = 200): Promise<ViewerRow[]> {
  const rows = await query<Record<string, unknown>>(
    `select id, first_seen, last_seen, viewer_email, email_verified, country, city, device, browser, os, referrer_host,
            max_position_sec, watched_sec, completion, ended, cta_clicked
       from view_sessions where video_id = $1 order by first_seen desc limit $2::int`,
    [videoId, limit],
  );
  const text = (v: unknown) => (v == null ? null : String(v));
  return rows.map((r) => ({
    sessionId: String(r.id),
    firstSeen: toIso(r.first_seen)!,
    lastSeen: toIso(r.last_seen)!,
    email: text(r.viewer_email),
    emailVerified: r.email_verified === true,
    country: text(r.country),
    city: text(r.city),
    device: text(r.device),
    browser: text(r.browser),
    os: text(r.os),
    referrerHost: text(r.referrer_host),
    maxPositionSec: Number(r.max_position_sec),
    watchedSec: Number(r.watched_sec),
    percentWatched: Number(r.completion),
    ended: r.ended === true,
    ctaClicked: r.cta_clicked === true,
  }));
}
