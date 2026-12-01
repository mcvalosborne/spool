import { z } from "zod";
import { getRetention, listViewers } from "./analytics";
import { BrandRightsError, brandPatchSchema, getBrand, updateBrand } from "./brand";
import { listComments } from "./comments";
import { query } from "./db";
import { env } from "./env";
import { isVideoId } from "./ids";
import { searchVideos } from "./search";
import {
  addSnippets,
  createTag,
  deleteSnippet,
  findTagByName,
  isSnippetId,
  listSnippets,
  publicTagsFor,
  listTags,
  TagError,
  tagInputSchema,
  updateSnippet,
  updateTag,
} from "./tags";
import { embedCode, transcriptSections } from "./seo";
import {
  embedUrl,
  getVideo,
  getVideoWithStats,
  isEmbeddable,
  isPublic,
  listReadyVideos,
  listVideosWithStats,
  patchVideoSchema,
  toApiVideo,
  updateVideo,
} from "./videos";

/**
 * A Model Context Protocol server over Streamable HTTP, stateless: every POST is one
 * JSON-RPC message (or a batch) answered with plain JSON. No sessions, no server-sent events.
 * Auth happens in the route; everything here runs as the site owner.
 */

export const PROTOCOL_VERSIONS = [
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
];
const SERVER_INFO = { name: "spool", title: "Spool", version: "1.0.0" };

const INSTRUCTIONS = `Spool is the owner's self-hosted video share site. Each video has a share link the owner sends to people.
- Start with list_videos to find a video id; titles are how the owner refers to videos.
- search_transcripts finds where a topic is discussed across all videos, with timestamped links.
- get_video returns stats, chapters, comments and viewers; pass include_transcript to read what was said.
- update_video changes a share link: title, folder, public (indexable by search engines), description, password, expiry, comments, downloads, call-to-action button, or revoked (turns the link off).
- get_embed_code gives HTML to put a video on another website. It only works for open links without a password or email gate.
- get_brand / set_brand control the logo, colours and font viewers see on every share page.
- activity_summary reports views and comments across all videos for the last N days.
- Tagging: list_tags shows the owner's codebook. To tag a video, read its transcript (get_video with include_transcript), then tag_moments with timestamps and quotes. Your moments are 'suggested' until the owner accepts them. get_moments answers "every moment tagged X". Keep tags private unless the owner says otherwise.
Nothing here deletes a video. Ask before turning a link off, making a video public, or changing the brand.`;

interface ToolContext {
  base: string;
}

interface Tool<S extends z.ZodType> {
  name: string;
  title: string;
  description: string;
  input: S;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint: false;
  };
  run: (args: z.infer<S>, ctx: ToolContext) => Promise<unknown>;
}

class ToolError extends Error {}

const tool = <S extends z.ZodType>(t: Tool<S>) =>
  t as unknown as Tool<z.ZodType>;

const videoId = z
  .string()
  .describe("The video id from list_videos, e.g. A6QVPrU0fHl6xrCTORO4IN.");

async function mustGet(id: string) {
  if (!isVideoId(id))
    throw new ToolError("No video with that id. Call list_videos to find it.");
  const found = await getVideoWithStats(id);
  if (!found)
    throw new ToolError("No video with that id. Call list_videos to find it.");
  return found;
}

const pct = (n: number) => Math.round(n * 1000) / 10;

const TOOLS = [
  tool({
    name: "list_videos",
    title: "List videos",
    description:
      "List the owner's videos, newest first, with share link, status and headline stats. Filter by folder or by words in the title.",
    input: z.object({
      search: z
        .string()
        .max(200)
        .optional()
        .describe(
          "Only videos whose title contains these words (case-insensitive).",
        ),
      folder: z
        .string()
        .max(200)
        .optional()
        .describe(
          'Only videos in this folder. Use "" for videos in no folder.',
        ),
      limit: z
        .number()
        .int()
        .min(1)
        .max(200)
        .optional()
        .describe("Most videos to return. Default 50."),
    }),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async run({ search, folder, limit }, { base }) {
      const words = (search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      const all = await listVideosWithStats();
      const matched = all.filter(({ video }) => {
        if (folder !== undefined && (video.folder ?? "") !== folder.trim())
          return false;
        const title = video.title.toLowerCase();
        return words.every((w) => title.includes(w));
      });
      const videos = matched.slice(0, limit ?? 50).map(({ video, stats }) => {
        const v = toApiVideo(video, stats, base);
        return {
          id: v.id,
          title: v.title,
          folder: v.folder,
          shareUrl: v.shareUrl,
          linkStatus: v.linkStatus,
          createdAt: v.createdAt,
          durationSec: Math.round(v.durationSec),
          public: v.publicActive,
          hasPassword: v.hasPassword,
          requireEmail: v.requireEmail,
          views: stats.views,
          uniqueViewers: stats.uniqueViewers,
          avgPercentWatched: pct(stats.avgPercentWatched),
          comments: stats.comments,
        };
      });
      return { total: matched.length, returned: videos.length, videos };
    },
  }),

  tool({
    name: "search_transcripts",
    title: "Search transcripts",
    description:
      "Find the moments in the owner's videos where a topic comes up. Searches what was said, chapter titles and video titles, and returns the best passages with a timestamp and a link that opens the video at that moment. Use it to find which video covers something, or where in a video it's said.",
    input: z.object({
      query: z.string().min(1).max(300).describe("Words or a question, e.g. 'pricing for small teams'."),
      video_id: z.string().optional().describe("Only search this video."),
      limit: z.number().int().min(1).max(50).optional().describe("Most passages to return. Default 10."),
    }),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async run({ query, video_id, limit }, { base }) {
      const videos = await listReadyVideos();
      const hits = searchVideos(videos, query, { base, videoId: video_id, limit: limit ?? 10 });
      const withTranscript = videos.filter((v) => v.captions?.length).length;
      return { query, videosSearched: videos.length, videosWithTranscripts: withTranscript, hits };
    },
  }),

  tool({
    name: "get_video",
    title: "Get a video",
    description:
      "Everything about one video: link settings, stats, where viewers stopped watching, chapters, comments and recent viewers. Set include_transcript to also get what was said, with timestamps.",
    input: z.object({
      id: videoId,
      include_transcript: z
        .boolean()
        .optional()
        .describe("Include the transcript, grouped by chapter. Default false."),
    }),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async run({ id, include_transcript }, { base }) {
      const { video, stats } = await mustGet(id);
      const [retention, viewers, comments] = await Promise.all([
        getRetention(video),
        listViewers(id, 25),
        listComments(id),
      ]);
      const api = toApiVideo(video, stats, base);
      // Where the audience thins out: share of sessions still watching at each tenth of the video.
      const stillWatching =
        retention.sessions > 0
          ? Array.from({ length: 10 }, (_, i) => {
              const b = Math.min(
                retention.buckets.length - 1,
                Math.floor((i / 10) * retention.buckets.length),
              );
              return {
                atSec: Math.round(b * retention.bucketSec),
                percent: pct((retention.buckets[b] ?? 0) / retention.sessions),
              };
            })
          : [];
      return {
        ...api,
        stats: {
          ...stats,
          avgPercentWatched: pct(stats.avgPercentWatched),
          completionRate: pct(stats.completionRate),
        },
        stillWatching,
        comments: comments.map((c) => ({
          kind: c.kind,
          name: c.name,
          body: c.body,
          atSec: c.atSec,
          createdAt: c.createdAt,
        })),
        recentViewers: viewers.map((v) => ({
          firstSeen: v.firstSeen,
          email: v.email,
          country: v.country,
          device: v.device,
          referrerHost: v.referrerHost,
          percentWatched: pct(v.percentWatched),
          clickedButton: v.ctaClicked,
        })),
        ...(include_transcript
          ? {
              transcript: video.captions
                ? transcriptSections(video.captions, video.chapters ?? []).map(
                    (s) => ({
                      chapter: s.title,
                      atSec: Math.floor(s.at),
                      paragraphs: s.paragraphs.map((p) => ({
                        atSec: Math.floor(p.at),
                        text: p.text,
                      })),
                    }),
                  )
                : null,
            }
          : {}),
      };
    },
  }),

  tool({
    name: "update_video",
    title: "Change a share link",
    description:
      "Change one video's share link. Send only the fields to change. revoked: true turns the link off (reversible). public: true lets search engines and AI tools index the page and its transcript; it only takes effect while the link is on and has no password or email gate.",
    input: z.object({
      id: videoId,
      title: z.string().min(1).max(200).optional(),
      folder: z
        .string()
        .max(80)
        .nullable()
        .optional()
        .describe("Folder name, or null for none."),
      public: z.boolean().optional(),
      description: z
        .string()
        .max(300)
        .nullable()
        .optional()
        .describe("One or two sentences for search results."),
      password: z
        .string()
        .min(1)
        .max(200)
        .nullable()
        .optional()
        .describe("Viewers must type this. null removes it."),
      requireEmail: z
        .boolean()
        .optional()
        .describe("Viewers must confirm their email before watching."),
      expiresAt: z.iso
        .datetime({ offset: true })
        .nullable()
        .optional()
        .describe("ISO date-time the link stops working, or null."),
      allowComments: z.boolean().optional(),
      allowDownload: z.boolean().optional(),
      revoked: z
        .boolean()
        .optional()
        .describe("true turns the link off; false turns it back on."),
      ctaLabel: z
        .string()
        .max(40)
        .nullable()
        .optional()
        .describe("Call-to-action button text, e.g. 'Book a call'."),
      ctaUrl: z
        .string()
        .max(2000)
        .nullable()
        .optional()
        .describe("Where the button goes (https://)."),
    }),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    async run({ id, ...changes }, { base }) {
      await mustGet(id);
      const parsed = patchVideoSchema.safeParse(changes);
      if (!parsed.success) {
        throw new ToolError(
          parsed.error.issues
            .map((i) => `${i.path.join(".") || "input"}: ${i.message}`)
            .join("; "),
        );
      }
      await updateVideo(id, parsed.data);
      const { video, stats } = await mustGet(id);
      const v = toApiVideo(video, stats, base);
      return {
        id: v.id,
        title: v.title,
        shareUrl: v.shareUrl,
        linkStatus: v.linkStatus,
        folder: v.folder,
        public: v.public,
        publicActive: v.publicActive,
        description: v.description,
        hasPassword: v.hasPassword,
        requireEmail: v.requireEmail,
        expiresAt: v.expiresAt,
        allowComments: v.allowComments,
        allowDownload: v.allowDownload,
        ctaLabel: v.ctaLabel,
        ctaUrl: v.ctaUrl,
        embedUrl: v.embedUrl,
      };
    },
  }),

  tool({
    name: "get_embed_code",
    title: "Get embed code",
    description:
      "HTML to put a video on another website. 'full' adds the transcript and search data to that page so it gets the search credit; 'iframe' is the player alone. Fails for links that are off, expired, or have a password or email gate.",
    input: z.object({ id: videoId }),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async run({ id }, { base }) {
      if (!isVideoId(id)) throw new ToolError("No video with that id.");
      const video = await getVideo(id);
      if (!video || video.status !== "ready")
        throw new ToolError("No video with that id.");
      if (!isEmbeddable(video)) {
        throw new ToolError(
          "This link can't be embedded: turn it on and remove its password and email gate first.",
        );
      }
      const brand = await getBrand();
      const keywords = isPublic(video) ? (await publicTagsFor(id)).map((t) => t.name) : [];
      const code = embedCode(video, base, brand.name || env().ownerName || null, keywords);
      return { embedUrl: embedUrl(base, id), public: isPublic(video), ...code };
    },
  }),

  tool({
    name: "get_brand",
    title: "Get brand",
    description:
      "The logo, name, colours, font and home page viewers see on share pages. Empty strings mean Spool's default.",
    input: z.object({}),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async run() {
      const b = await getBrand();
      return { ...b, logo: b.logo ? `(set, ${b.logo.length} characters)` : "" };
    },
  }),

  tool({
    name: "set_brand",
    title: "Set brand",
    description:
      'Change the look of every share page. Send only the fields to change; "" resets a field to Spool\'s default. Colours are #RRGGBB. font is one of: DM Sans, IBM Plex Sans, Lato, Manrope, Montserrat, Nunito Sans, Open Sans, Outfit, Plus Jakarta Sans, Poppins, Roboto, Source Sans 3, Work Sans. logo is a base64 data URI (SVG, PNG, JPEG or WebP, under 100 KB). Check that text on background has at least 4.5:1 contrast.',
    input: z.object({
      name: z.string().max(60).optional(),
      accent: z
        .string()
        .max(7)
        .optional()
        .describe("Buttons, links and progress bar, #RRGGBB."),
      background: z
        .string()
        .max(7)
        .optional()
        .describe("Page background, #RRGGBB."),
      text: z.string().max(7).optional().describe("Body text, #RRGGBB."),
      font: z.string().max(40).optional(),
      homeUrl: z
        .string()
        .max(500)
        .optional()
        .describe("The brand's website, https:// only."),
      logo: z.string().max(150_000).optional(),
      redirectRoot: z
        .boolean()
        .optional()
        .describe("Send visitors of the site's front page to homeUrl."),
      confirm_rights: z
        .boolean()
        .optional()
        .describe("true once the owner has told you they own this brand or have permission to use it. Required the first time a brand is set."),
    }),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    async run({ confirm_rights, ...args }) {
      const parsed = brandPatchSchema.safeParse({ ...args, ...(confirm_rights ? { confirmRights: true } : {}) });
      if (!parsed.success) {
        throw new ToolError(
          parsed.error.issues
            .map((i) => `${i.path.join(".") || "input"}: ${i.message}`)
            .join("; "),
        );
      }
      let b;
      try {
        b = await updateBrand(parsed.data);
      } catch (e) {
        if (e instanceof BrandRightsError) {
          throw new ToolError("Ask the owner to confirm they own this brand or may use it, then call set_brand again with confirm_rights: true.");
        }
        throw e;
      }
      return { ...b, logo: b.logo ? `(set, ${b.logo.length} characters)` : "" };
    },
  }),

  tool({
    name: "activity_summary",
    title: "Activity summary",
    description:
      "Views and comments across all videos over the last N days (default 7): totals, the most-watched videos, and the newest comments.",
    input: z.object({
      days: z
        .number()
        .int()
        .min(1)
        .max(90)
        .optional()
        .describe("How many days back. Default 7."),
    }),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async run({ days }, { base }) {
      const n = days ?? 7;
      const views = await query<{
        video_id: string;
        title: string;
        views: number;
        avg: number;
        finished: number;
      }>(
        `select s.video_id, v.title, count(*)::int as views, coalesce(avg(s.completion), 0)::float as avg,
                count(*) filter (where s.completion >= 0.9)::int as finished
           from view_sessions s join videos v on v.id = s.video_id
          where s.first_seen > now() - ($1::int * interval '1 day')
          group by s.video_id, v.title order by views desc limit 10`,
        [n],
      );
      const totals = await query<{ views: number; videos: number }>(
        `select count(*)::int as views, count(distinct video_id)::int as videos
           from view_sessions where first_seen > now() - ($1::int * interval '1 day')`,
        [n],
      );
      const comments = await query<{
        video_id: string;
        title: string;
        name: string;
        body: string;
        created_at: Date;
      }>(
        `select c.video_id, v.title, c.name, c.body, c.created_at
           from comments c join videos v on v.id = c.video_id
          where c.kind = 'comment' and c.created_at > now() - ($1::int * interval '1 day')
          order by c.created_at desc limit 20`,
        [n],
      );
      return {
        days: n,
        totalViews: totals[0]?.views ?? 0,
        videosWatched: totals[0]?.videos ?? 0,
        newComments: comments.length,
        topVideos: views.map((r) => ({
          id: r.video_id,
          title: r.title,
          shareUrl: `${base}/v/${r.video_id}`,
          views: Number(r.views),
          avgPercentWatched: pct(Number(r.avg)),
          finished: Number(r.finished),
        })),
        latestComments: comments.map((c) => ({
          videoId: c.video_id,
          title: c.title,
          name: c.name,
          body: c.body,
          createdAt: new Date(c.created_at).toISOString(),
        })),
      };
    },
  }),
  tool({
    name: "list_tags",
    title: "List tags",
    description:
      "The owner's tags (their codebook for transcripts): name, description, colour, whether it shows on public pages, and how many moments use it. Read this before tagging so you use existing tags and their meanings.",
    input: z.object({}),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async run() {
      const tags = await listTags();
      return {
        tags: tags.map((t) => ({
          name: t.name,
          description: t.description,
          color: t.color,
          public: t.public,
          acceptedMoments: t.accepted,
          suggestedMoments: t.suggested,
          videos: t.videos,
        })),
      };
    },
  }),

  tool({
    name: "save_tag",
    title: "Create or change a tag",
    description:
      "Create a tag, or change one by name. Give it a short name and a one-line description of what counts, so tagging stays consistent. public: true makes the tag show on public share pages and in their search data; leave it false for internal tags (objections, sentiment, people, competitors). Ask the owner before making a tag public.",
    input: z.object({
      name: z.string().min(1).max(40).describe("The tag's name, e.g. 'Pricing'. Matches an existing tag case-insensitively."),
      rename_to: z.string().min(1).max(40).optional(),
      description: z.string().max(300).optional().describe("What counts as this tag."),
      color: z.string().max(7).optional().describe("#RRGGBB. Picked for you if left out."),
      public: z.boolean().optional(),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run({ name, rename_to, ...rest }) {
      try {
        const existing = await findTagByName(name);
        if (existing) {
          const patch = tagInputSchema.partial().parse({ ...rest, ...(rename_to ? { name: rename_to } : {}) });
          if (Object.keys(patch).length === 0) return { tag: existing, created: false };
          return { tag: await updateTag(existing.id, patch), created: false };
        }
        const input = tagInputSchema.parse({ name: rename_to ?? name, ...rest });
        return { tag: await createTag(input), created: true };
      } catch (e) {
        if (e instanceof TagError) throw new ToolError(e.message);
        if (e instanceof z.ZodError) throw new ToolError(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
        throw e;
      }
    },
  }),

  tool({
    name: "tag_moments",
    title: "Tag moments in a video",
    description:
      "Mark spans of one video with tags. Read the transcript with get_video (include_transcript) first and use its timestamps. Each moment needs a tag name, start and end in seconds, and ideally the exact quote. Moments you add are 'suggested' until the owner accepts them in the dashboard, unless the owner asked you to accept them directly. Unknown tag names are refused: create them with save_tag first.",
    input: z.object({
      video_id: videoId,
      moments: z
        .array(
          z.object({
            tag: z.string().min(1).max(40),
            start_sec: z.number().min(0),
            end_sec: z.number().min(0),
            quote: z.string().max(600).optional().describe("The words spoken. Filled from the transcript if left out."),
            note: z.string().max(300).optional().describe("Why it fits, in a few words."),
            confidence: z.number().min(0).max(1).optional(),
          }),
        )
        .min(1)
        .max(100),
      status: z.enum(["suggested", "accepted"]).optional().describe("Default suggested."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run({ video_id, moments, status }, { base }) {
      const { video } = await mustGet(video_id);
      const tags = await listTags();
      const byName = new Map(tags.map((t) => [t.name.toLowerCase(), t]));
      const unknown = [...new Set(moments.map((m) => m.tag).filter((n) => !byName.has(n.trim().toLowerCase())))];
      if (unknown.length) {
        throw new ToolError(
          `Unknown tag${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}. Existing tags: ${tags.map((t) => t.name).join(", ") || "none yet"}. Create new ones with save_tag.`,
        );
      }
      try {
        const added = await addSnippets(
          video,
          moments.map((m) => ({
            tagId: byName.get(m.tag.trim().toLowerCase())!.id,
            startSec: m.start_sec,
            endSec: m.end_sec,
            quote: m.quote,
            note: m.note,
            confidence: m.confidence,
            source: "ai" as const,
            status: status ?? "suggested",
          })),
        );
        return {
          added: added.length,
          status: status ?? "suggested",
          review: `${base}/dashboard/${video.id}#tags`,
          moments: added.map((s) => ({ id: s.id, startSec: Math.floor(s.startSec), endSec: Math.ceil(s.endSec), quote: s.quote })),
        };
      } catch (e) {
        if (e instanceof TagError) throw new ToolError(e.message);
        throw e;
      }
    },
  }),

  tool({
    name: "get_moments",
    title: "Get tagged moments",
    description:
      "Tagged moments across videos, filtered by tag name, video or status. Each has the quote, times, a link that opens the video at that moment, and its id (for update_moment). Use it to answer questions like 'every time someone raised pricing'.",
    input: z.object({
      tag: z.string().max(40).optional(),
      video_id: z.string().optional(),
      status: z.enum(["suggested", "accepted"]).optional().describe("Leave out for both."),
      limit: z.number().int().min(1).max(500).optional().describe("Default 100."),
    }),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async run({ tag, video_id, status, limit }, { base }) {
      let tagId: string | undefined;
      if (tag) {
        const t = await findTagByName(tag);
        if (!t) throw new ToolError(`No tag called "${tag}". Call list_tags.`);
        tagId = t.id;
      }
      const [snippets, tags, videos] = await Promise.all([
        listSnippets({ tagId, videoId: video_id, status, limit: limit ?? 100 }),
        listTags(),
        listReadyVideos(),
      ]);
      const tagName = new Map(tags.map((t) => [t.id, t.name]));
      const title = new Map(videos.map((v) => [v.id, v.title]));
      return {
        count: snippets.length,
        moments: snippets.map((s) => ({
          id: s.id,
          tag: tagName.get(s.tagId) ?? null,
          videoId: s.videoId,
          videoTitle: title.get(s.videoId) ?? null,
          startSec: Math.floor(s.startSec),
          endSec: Math.ceil(s.endSec),
          quote: s.quote,
          note: s.note,
          status: s.status,
          source: s.source,
          link: `${base}/v/${s.videoId}?t=${Math.floor(s.startSec)}`,
        })),
      };
    },
  }),

  tool({
    name: "update_moment",
    title: "Change or remove a tagged moment",
    description:
      "Accept a suggested moment, move it to another tag, adjust its times, or remove it (remove: true). Removing only deletes the tag mark, never the video.",
    input: z.object({
      id: z.string().describe("The moment id from get_moments or tag_moments."),
      status: z.enum(["suggested", "accepted"]).optional(),
      tag: z.string().max(40).optional().describe("Move it to this tag."),
      start_sec: z.number().min(0).optional(),
      end_sec: z.number().min(0).optional(),
      remove: z.boolean().optional(),
    }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    async run({ id, status, tag, start_sec, end_sec, remove }) {
      if (!isSnippetId(id)) throw new ToolError("No moment with that id.");
      if (remove) {
        if (!(await deleteSnippet(id))) throw new ToolError("No moment with that id.");
        return { id, removed: true };
      }
      let tagId: string | undefined;
      if (tag) {
        const t = await findTagByName(tag);
        if (!t) throw new ToolError(`No tag called "${tag}".`);
        tagId = t.id;
      }
      try {
        const patch = { status, tagId, startSec: start_sec, endSec: end_sec };
        const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
        if (Object.keys(clean).length === 0) throw new ToolError("Nothing to change.");
        const s = await updateSnippet(id, clean);
        if (!s) throw new ToolError("No moment with that id.");
        return { id: s.id, status: s.status, startSec: s.startSec, endSec: s.endSec };
      } catch (e) {
        if (e instanceof TagError) throw new ToolError(e.message);
        throw e;
      }
    },
  }),
];

const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

function toolList() {
  return TOOLS.map((t) => {
    const schema = z.toJSONSchema(t.input, { io: "input" }) as Record<
      string,
      unknown
    >;
    delete schema.$schema;
    return {
      name: t.name,
      title: t.title,
      description: t.description,
      inputSchema: schema,
      annotations: { title: t.title, ...t.annotations },
    };
  });
}

type JsonRpcId = string | number | null;
interface JsonRpcMessage {
  jsonrpc?: unknown;
  id?: JsonRpcId;
  method?: unknown;
  params?: unknown;
}

const ok = (id: JsonRpcId, result: unknown) => ({ jsonrpc: "2.0", id, result });
const err = (id: JsonRpcId, code: number, message: string) => ({
  jsonrpc: "2.0",
  id,
  error: { code, message },
});

async function callTool(params: unknown, ctx: ToolContext) {
  const p = (params ?? {}) as { name?: unknown; arguments?: unknown };
  const t = typeof p.name === "string" ? BY_NAME.get(p.name) : undefined;
  if (!t) return null;
  const parsed = t.input.safeParse(p.arguments ?? {});
  if (!parsed.success) {
    const msg = parsed.error.issues
      .map((i) => `${i.path.join(".") || "input"}: ${i.message}`)
      .join("; ");
    return {
      content: [{ type: "text", text: `Invalid arguments. ${msg}` }],
      isError: true,
    };
  }
  try {
    const data = await t.run(parsed.data, ctx);
    return {
      content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
      structuredContent: data as Record<string, unknown>,
    };
  } catch (e) {
    if (e instanceof ToolError)
      return { content: [{ type: "text", text: e.message }], isError: true };
    console.error(
      `[spool] mcp tool ${t.name} failed:`,
      e instanceof Error ? e.message : e,
    );
    return {
      content: [
        { type: "text", text: "Something went wrong on the Spool site." },
      ],
      isError: true,
    };
  }
}

/** Handle one JSON-RPC message. Returns null for notifications (no reply). */
export async function handleMessage(
  msg: JsonRpcMessage,
  ctx: ToolContext,
): Promise<object | null> {
  const isRequest = msg.id !== undefined && msg.id !== null;
  if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return isRequest ? err(msg.id ?? null, -32600, "Invalid request") : null;
  }
  if (!isRequest) return null; // notifications/initialized, notifications/cancelled, …
  const id = msg.id as JsonRpcId;
  switch (msg.method) {
    case "initialize": {
      const asked = (msg.params as { protocolVersion?: unknown } | undefined)
        ?.protocolVersion;
      const version =
        typeof asked === "string" && PROTOCOL_VERSIONS.includes(asked)
          ? asked
          : PROTOCOL_VERSIONS[0];
      return ok(id, {
        protocolVersion: version,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return ok(id, {});
    case "tools/list":
      return ok(id, { tools: toolList() });
    case "tools/call": {
      const result = await callTool(msg.params, ctx);
      return result ? ok(id, result) : err(id, -32602, "Unknown tool");
    }
    case "resources/list":
      return ok(id, { resources: [] });
    case "prompts/list":
      return ok(id, { prompts: [] });
    default:
      return err(id, -32601, "Method not found");
  }
}

/** A POST body: one message or a batch. Returns the reply body, or null when nothing needs a reply. */
export async function handleBody(
  body: unknown,
  ctx: ToolContext,
): Promise<object | null> {
  if (Array.isArray(body)) {
    if (body.length === 0 || body.length > 20)
      return err(null, -32600, "Invalid request");
    const replies = (
      await Promise.all(
        body.map((m) => handleMessage(m as JsonRpcMessage, ctx)),
      )
    ).filter(Boolean);
    return replies.length ? (replies as object[]) : null;
  }
  if (!body || typeof body !== "object")
    return err(null, -32600, "Invalid request");
  return handleMessage(body as JsonRpcMessage, ctx);
}
