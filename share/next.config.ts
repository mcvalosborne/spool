import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

/**
 * Origins the browser needs for media when the s3 driver is on: the endpoint
 * itself (path-style) and the bucket subdomain (virtual-hosted style).
 * Read at build time, so S3_ENDPOINT / S3_BUCKET must be set when building.
 */
function storageOrigins(): string[] {
  if ((process.env.STORAGE_DRIVER ?? "local") !== "s3" || !process.env.S3_ENDPOINT) return [];
  try {
    const u = new URL(process.env.S3_ENDPOINT);
    const out = [u.origin];
    if (process.env.S3_BUCKET) out.push(`${u.protocol}//${process.env.S3_BUCKET}.${u.host}`);
    return out;
  } catch {
    return [];
  }
}

/**
 * Who may put the embed player in an iframe: EMBED_ORIGINS (space-separated origins, e.g.
 * "https://example.com https://www.example.com"), or any site when unset. Only /v/<id>/embed
 * can be framed; every other page refuses.
 */
function embedAncestors(): string {
  const list = (process.env.EMBED_ORIGINS ?? "")
    .split(/\s+/)
    .filter((o) => /^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(o));
  return list.length ? list.join(" ") : "*";
}

const s3 = storageOrigins().join(" ");
const cspBase = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${s3}`.trim(),
  `media-src 'self' blob: ${s3}`.trim(),
  `connect-src 'self' ${s3}${isDev ? " ws: wss:" : ""}`.trim(),
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
];
const csp = [...cspBase, "frame-ancestors 'none'"].join("; ");
const embedCsp = [...cspBase, `frame-ancestors ${embedAncestors()}`].join("; ");

const security = [
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(self), display-capture=(self), geolocation=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  serverExternalPackages: ["@electric-sql/pglite", "postgres"],
  // Blog posts are read from disk when a page is rebuilt, so ship them with every route.
  outputFileTracingIncludes: { "/*": ["./content/blog/**"] },
  async headers() {
    return [
      {
        // Out of search engines: everything except the landing page, the blog, the sitemap, share pages
        // (each one sets its own robots tag, open only for public videos) and their poster images.
        source: "/:path((?!blog(?:/|$)|sitemap\\.xml$|v/[^/]+(?:/embed)?$|api/v/[^/]+/poster$).+)",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      {
        source: "/",
        headers: [...security, { key: "X-Frame-Options", value: "DENY" }, { key: "Content-Security-Policy", value: csp }],
      },
      {
        // Every page except the embed player refuses to be framed.
        source: "/:path((?!v/[^/]+/embed$).+)",
        headers: [...security, { key: "X-Frame-Options", value: "DENY" }, { key: "Content-Security-Policy", value: csp }],
      },
      {
        source: "/v/:id/embed",
        headers: [...security, { key: "Content-Security-Policy", value: embedCsp }],
      },
    ];
  },
};

export default nextConfig;
