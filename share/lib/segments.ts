import type { Retention } from "./analytics";

/** Viewing broken down by chapter and by tag, from the retention buckets. Pure. */

export interface ChapterRow {
  title: string;
  startSec: number;
  endSec: number;
  /** Share of viewing sessions that watched the chapter's opening seconds, 0..1, or null with no views. */
  reached: number | null;
  /** Share of sessions that were watching at the start but not at the end, 0..1. */
  left: number | null;
  comments: number;
}

export interface TagRow {
  tagId: string;
  moments: number;
  /** Average share of sessions watching during this tag's moments, 0..1. */
  watching: number | null;
}

/** Share of sessions watching at second `t`. */
export function watchingAt(r: Retention, t: number): number | null {
  if (r.sessions === 0 || r.buckets.length === 0) return null;
  const i = Math.min(r.buckets.length - 1, Math.max(0, Math.floor(t / r.bucketSec)));
  return (r.buckets[i] ?? 0) / r.sessions;
}

/** Average share watching across a span. */
function watchingOver(r: Retention, a: number, b: number): number | null {
  if (r.sessions === 0) return null;
  const from = Math.max(0, Math.floor(a / r.bucketSec));
  const to = Math.min(r.buckets.length - 1, Math.max(from, Math.ceil(b / r.bucketSec) - 1));
  let sum = 0;
  for (let i = from; i <= to; i++) sum += r.buckets[i] ?? 0;
  return sum / (to - from + 1) / r.sessions;
}

export function chapterRows(
  r: Retention,
  durationSec: number,
  chapters: ReadonlyArray<readonly [number, string]>,
  commentTimes: number[],
): ChapterRow[] {
  if (chapters.length < 2) return [];
  return chapters.map(([at, title], i) => {
    const end = chapters[i + 1]?.[0] ?? durationSec;
    const reached = watchingAt(r, at + 0.01);
    const atEnd = watchingAt(r, Math.max(at, end - 0.5));
    return {
      title,
      startSec: at,
      endSec: end,
      reached,
      left: reached === null || atEnd === null ? null : Math.max(0, reached - atEnd),
      comments: commentTimes.filter((t) => t >= at && t < end).length,
    };
  });
}

export function tagRows(
  r: Retention,
  snippets: ReadonlyArray<{ tagId: string; startSec: number; endSec: number; status: string }>,
): TagRow[] {
  const by = new Map<string, Array<[number, number]>>();
  for (const s of snippets) {
    if (s.status !== "accepted") continue;
    by.set(s.tagId, [...(by.get(s.tagId) ?? []), [s.startSec, s.endSec]]);
  }
  return [...by.entries()].map(([tagId, spans]) => {
    const values = spans.map(([a, b]) => watchingOver(r, a, b)).filter((v): v is number => v !== null);
    return {
      tagId,
      moments: spans.length,
      watching: values.length ? values.reduce((x, y) => x + y, 0) / values.length : null,
    };
  });
}
