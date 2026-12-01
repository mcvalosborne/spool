import { shareUrl, type Caption, type Video } from "./videos";

/**
 * Word search across video transcripts, chapter titles and video titles.
 * Runs in memory: a single owner's library is small enough, and it needs no search index.
 */

export interface SearchHit {
  videoId: string;
  title: string;
  /** Seconds into the video where the matching passage starts. */
  atSec: number;
  /** Chapter the passage sits in, if the video has chapters. */
  chapter: string | null;
  /** The passage, a few caption lines around the match. */
  snippet: string;
  /** Opens the share page at that moment. */
  link: string;
  /** Higher is better: words matched, with a bonus for the exact phrase. */
  score: number;
  /** "transcript", "chapter" or "title": what matched. */
  matchedIn: "transcript" | "chapter" | "title";
}

const STOP = new Set(
  "a an and are as at be but by do for from how i in is it its of on or so that the this to was we what when where which who why will with you your".split(
    " ",
  ),
);

const normal = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9\s']/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Query words to look for, each cut to a short stem so "pricing" finds "price" and "prices". */
export function queryTerms(query: string): string[] {
  const words = normal(query)
    .split(" ")
    .map((w) => w.replace(/'s$/, "").replace(/'/g, ""))
    .filter((w) => w && !STOP.has(w));
  const stems = words.map((w) =>
    w.length > 4 ? w.slice(0, Math.max(4, w.length - 3)) : w,
  );
  return [...new Set(stems)];
}

function wordsOf(text: string): string[] {
  return normal(text)
    .split(" ")
    .map((w) => w.replace(/'/g, ""));
}

/** How many of the terms appear in the text, plus a bonus when the whole phrase does. */
function scoreText(text: string, terms: string[], phrase: string): number {
  if (terms.length === 0) return 0;
  const words = wordsOf(text);
  let found = 0;
  for (const t of terms) if (words.some((w) => w.startsWith(t))) found++;
  if (found === 0) return 0;
  let score = found / terms.length;
  if (phrase.includes(" ") && normal(text).includes(phrase)) score += 1;
  return score;
}

function chapterAt(video: Video, at: number): string | null {
  let current: string | null = null;
  for (const [start, title] of video.chapters ?? []) {
    if (start <= at + 0.01) current = title;
    else break;
  }
  return current;
}

const WINDOW = 2; // caption lines either side of the matching one

const NEAR_SEC = 8; // neighbours further away than this belong to a different moment

function passage(cues: Caption[], i: number) {
  let from = i;
  while (from > 0 && i - from < WINDOW && cues[i]![0] - cues[from - 1]![1] <= NEAR_SEC) from--;
  let to = i;
  while (to < cues.length - 1 && to - i < WINDOW && cues[to + 1]![0] - cues[i]![1] <= NEAR_SEC) to++;
  const slice = cues.slice(from, to + 1);
  return { at: slice[0]![0], text: slice.map(([, , t]) => t).join(" ") };
}

export interface SearchOptions {
  /** Only this video. */
  videoId?: string;
  /** At most this many hits overall. Default 10. */
  limit?: number;
  /** At most this many hits per video. Default 3. */
  perVideo?: number;
  /** For the deep links. */
  base: string;
}

/** Find passages that answer a query, best first. */
export function searchVideos(
  videos: readonly Video[],
  query: string,
  o: SearchOptions,
): SearchHit[] {
  const terms = queryTerms(query);
  if (terms.length === 0) return [];
  const phrase = normal(query);
  const limit = o.limit ?? 10;
  const perVideo = o.perVideo ?? 3;
  const hits: SearchHit[] = [];

  for (const video of videos) {
    if (o.videoId && video.id !== o.videoId) continue;
    const page = shareUrl(o.base, video.id);
    const mine: SearchHit[] = [];
    const add = (h: Omit<SearchHit, "videoId" | "title" | "link">) =>
      mine.push({
        ...h,
        videoId: video.id,
        title: video.title,
        link: h.atSec > 0 ? `${page}?t=${Math.floor(h.atSec)}` : page,
      });

    const titleScore = scoreText(video.title, terms, phrase);
    if (titleScore > 0)
      add({
        atSec: 0,
        chapter: null,
        snippet: video.title,
        score: titleScore * 0.9,
        matchedIn: "title",
      });

    for (const [at, title] of video.chapters ?? []) {
      const s = scoreText(title, terms, phrase);
      if (s > 0)
        add({
          atSec: at,
          chapter: title,
          snippet: title,
          score: s * 0.95,
          matchedIn: "chapter",
        });
    }

    const cues = video.captions ?? [];
    // Score each line together with its neighbours, so a phrase split across two lines still matches.
    const scored = cues
      .map((_, i) => {
        const p = passage(cues, i);
        return {
          i,
          at: p.at,
          text: p.text,
          score:
            scoreText(p.text, terms, phrase) +
            scoreText(cues[i]![2], terms, phrase) * 0.25,
        };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.at - b.at);
    const taken: number[] = [];
    for (const x of scored) {
      // Skip passages that overlap one already taken.
      if (taken.some((i) => Math.abs(i - x.i) <= WINDOW * 2)) continue;
      taken.push(x.i);
      add({
        atSec: x.at,
        chapter: chapterAt(video, x.at),
        snippet: x.text,
        score: x.score,
        matchedIn: "transcript",
      });
      if (taken.length >= perVideo) break;
    }

    mine.sort((a, b) => b.score - a.score);
    hits.push(...mine.slice(0, perVideo));
  }

  return hits
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.title.localeCompare(b.title) ||
        a.atSec - b.atSec,
    )
    .slice(0, limit)
    .map((h) => ({
      ...h,
      score: Math.round(h.score * 100) / 100,
      atSec: Math.floor(h.atSec),
    }));
}
