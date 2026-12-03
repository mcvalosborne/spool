import type { MetadataRoute } from "next";

function origin(): string {
  return (process.env.PUBLIC_BASE_URL ?? "").trim().replace(/\/+$/, "") || "https://spool.cam";
}

/**
 * Crawlers, AI assistants included, may read the landing page, the blog, comparison pages,
 * llms.txt, landing images and share pages. Each share page carries its own
 * robots tag: index for public videos, noindex for everything else. Posters are open so public
 * videos can show a thumbnail in results. The dashboard and APIs stay out.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: ["/$", "/blog", "/vs/", "/llms.txt", "/sitemap.xml", "/landing/", "/v/", "/api/v/*/poster"], disallow: "/" }],
    sitemap: `${origin()}/sitemap.xml`,
  };
}
