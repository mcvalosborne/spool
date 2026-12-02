import type { MetadataRoute } from "next";
import { publishedPosts } from "@/lib/blog";
import { COMPARISONS } from "@/lib/marketing";
import { seoDescription } from "@/lib/seo";
import { listPublicVideos } from "@/lib/videos";

// Public videos change whenever the owner flips the switch, so build this per request.
export const dynamic = "force-dynamic";

function origin(): string {
  return (process.env.PUBLIC_BASE_URL ?? "").trim().replace(/\/+$/, "") || "https://spool.cam";
}

/** The pages search engines may index: the landing page, the blog and public videos. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = origin();
  const posts = publishedPosts().filter((p) => !p.draft);
  let videos: MetadataRoute.Sitemap = [];
  try {
    videos = (await listPublicVideos()).map((v) => ({
      url: `${base}/v/${v.id}`,
      lastModified: v.createdAt,
      priority: 0.5,
      videos: [
        {
          title: v.title,
          description: seoDescription(v),
          thumbnail_loc: v.hasPoster ? `${base}/api/v/${v.id}/poster` : `${base}/icon.svg`,
          player_loc: `${base}/v/${v.id}/embed`,
          duration: Math.round(v.durationSec),
          publication_date: v.createdAt,
        },
      ],
    }));
  } catch (err) {
    // A database hiccup shouldn't take the landing page and blog out of the sitemap.
    console.error("[spool] sitemap: public videos skipped:", err instanceof Error ? err.message : err);
  }
  return [
    { url: `${base}/`, changeFrequency: "weekly", priority: 1 },
    ...COMPARISONS.map((c) => ({ url: `${base}/vs/${c.slug}`, changeFrequency: "monthly" as const, priority: 0.7 })),
    ...(posts.length ? [{ url: `${base}/blog`, changeFrequency: "weekly" as const, priority: 0.7 }] : []),
    ...posts.map((p) => ({ url: `${base}/blog/${p.slug}`, lastModified: p.date, priority: 0.6 })),
    ...videos,
  ];
}
