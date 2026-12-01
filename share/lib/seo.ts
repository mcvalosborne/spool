import {
  embedUrl,
  shareUrl,
  type Caption,
  type Chapter,
  type Video,
} from "./videos";

/** Search-engine and embed helpers for public videos. Everything here is pure. */

export interface TranscriptParagraph {
  at: number;
  text: string;
}
export interface TranscriptSection {
  /** Chapter title, or null before the first chapter / when there are none. */
  title: string | null;
  at: number;
  paragraphs: TranscriptParagraph[];
}

/** Break captions into readable paragraphs: a new one after a 2 s pause or about 60 words. */
function paragraphs(cues: readonly Caption[]): TranscriptParagraph[] {
  const out: TranscriptParagraph[] = [];
  let cur: { at: number; words: string[]; end: number } | null = null;
  for (const [start, end, text] of cues) {
    if (!cur || start - cur.end > 2 || cur.words.length >= 60) {
      if (cur) out.push({ at: cur.at, text: cur.words.join(" ") });
      cur = { at: start, words: [], end };
    }
    cur.words.push(...text.split(/\s+/).filter(Boolean));
    cur.end = end;
  }
  if (cur && cur.words.length)
    out.push({ at: cur.at, text: cur.words.join(" ") });
  return out;
}

/** The transcript grouped under chapter headings, ready to render as page text. */
export function transcriptSections(
  captions: readonly Caption[],
  chapters: readonly Chapter[] = [],
): TranscriptSection[] {
  if (captions.length === 0) return [];
  const marks = chapters.length > 1 ? chapters : [];
  const sections: TranscriptSection[] = [];
  const bounds: Array<[number, string | null]> = [];
  if (!marks.length || marks[0]![0] > 0.5) bounds.push([0, null]);
  for (const [at, title] of marks) bounds.push([at, title]);
  bounds.forEach(([at, title], i) => {
    const until = bounds[i + 1]?.[0] ?? Infinity;
    const cues = captions.filter(([s]) => s >= at && s < until);
    if (cues.length) sections.push({ title, at, paragraphs: paragraphs(cues) });
  });
  return sections;
}

export function plainTranscript(captions: readonly Caption[]): string {
  return captions
    .map(([, , t]) => t)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/** ISO 8601 duration, e.g. 212.4 → "PT3M32S". */
export function isoDuration(sec: number): string {
  const total = Math.max(0, Math.round(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `PT${h ? `${h}H` : ""}${m ? `${m}M` : ""}${s || (!h && !m) ? `${s}S` : ""}`;
}

/** Description for search: the owner's, else the start of the transcript, else the title. */
export function seoDescription(video: Video): string {
  if (video.description) return video.description;
  const text = video.captions ? plainTranscript(video.captions) : "";
  if (!text) return video.title;
  return text.length > 160
    ? `${text.slice(0, 157).replace(/\s+\S*$/, "")}…`
    : text;
}

const TRANSCRIPT_MAX = 20_000;

/** schema.org VideoObject, with chapters as Clips so search can show key moments. */
export function videoJsonLd(
  video: Video,
  base: string,
  publisher: string | null,
  transcript = true,
  keywords: string[] = [],
) {
  const page = shareUrl(base, video.id);
  const chapters = video.chapters ?? [];
  const text =
    transcript && video.captions ? plainTranscript(video.captions) : "";
  return {
    "@context": "https://schema.org",
    "@type": "VideoObject",
    name: video.title,
    description: seoDescription(video),
    uploadDate: video.createdAt,
    duration: isoDuration(video.durationSec),
    url: page,
    embedUrl: embedUrl(base, video.id),
    ...(video.hasPoster
      ? { thumbnailUrl: [`${base}/api/v/${video.id}/poster`] }
      : {}),
    ...(text ? { transcript: text.slice(0, TRANSCRIPT_MAX) } : {}),
    ...(keywords.length ? { keywords: keywords.join(", ") } : {}),
    ...(publisher
      ? { publisher: { "@type": "Organization", name: publisher } }
      : {}),
    ...(chapters.length > 1
      ? {
          hasPart: chapters.map(([at, name], i) => ({
            "@type": "Clip",
            name,
            startOffset: Math.floor(at),
            endOffset: Math.floor(chapters[i + 1]?.[0] ?? video.durationSec),
            url: `${page}?t=${Math.floor(at)}`,
          })),
        }
      : {}),
  };
}

/** JSON for a <script type="application/ld+json">: every < escaped so it can't close the tag. */
export function jsonLdText(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface EmbedCode {
  /** Responsive iframe only. */
  iframe: string;
  /** iframe + the transcript as text on your page + VideoObject structured data. Best for search. */
  full: string;
}

/**
 * HTML to paste into another site. The transcript and structured data sit in the host page,
 * so search engines credit that page (not the share site) with the words in the video.
 */
export function embedCode(
  video: Video,
  base: string,
  publisher: string | null,
  keywords: string[] = [],
): EmbedCode {
  const ratio = `${video.width} / ${video.height}`;
  const iframe =
    `<div style="position:relative;aspect-ratio:${ratio};max-width:100%">` +
    `<iframe src="${escapeHtml(embedUrl(base, video.id))}" title="${escapeHtml(video.title)}" ` +
    `style="position:absolute;inset:0;width:100%;height:100%;border:0" ` +
    `allow="fullscreen; picture-in-picture" allowfullscreen loading="lazy"></iframe></div>`;
  const sections = video.captions
    ? transcriptSections(video.captions, video.chapters ?? [])
    : [];
  const transcript = sections.length
    ? `\n<details>\n<summary>Transcript</summary>\n` +
      sections
        .map(
          (s) =>
            (s.title ? `<h3>${escapeHtml(s.title)}</h3>\n` : "") +
            s.paragraphs.map((p) => `<p>${escapeHtml(p.text)}</p>`).join("\n"),
        )
        .join("\n") +
      `\n</details>`
    : "";
  const ld = `\n<script type="application/ld+json">${jsonLdText(videoJsonLd(video, base, publisher, true, keywords))}</script>`;
  return { iframe, full: iframe + transcript + ld };
}
