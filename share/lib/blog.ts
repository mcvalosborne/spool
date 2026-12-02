import fs from "node:fs";
import path from "node:path";
import { Marked } from "marked";

/**
 * Blog posts are Markdown files in content/blog with a small front matter block:
 *
 *   ---
 *   title: How to …
 *   description: One sentence for search results and the post list.
 *   date: 2026-12-01
 *   draft: true        (optional: hidden in production, shown by npm run dev)
 *   ---
 *
 * The file name, without .md, is the address: content/blog/self-host.md → /blog/self-host.
 */
export interface Post {
  slug: string;
  title: string;
  description: string;
  date: string;
  draft: boolean;
  markdown: string;
}

const DIR = path.join(process.cwd(), "content", "blog");

function parse(file: string): Post | null {
  const raw = fs.readFileSync(path.join(DIR, file), "utf8");
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(raw);
  if (!m) return null;
  const meta: Record<string, string> = {};
  for (const line of m[1]!.split("\n")) {
    const i = line.indexOf(":");
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^["']|["']$/g, "");
  }
  if (!meta.title || !/^\d{4}-\d{2}-\d{2}$/.test(meta.date ?? "")) return null;
  return {
    slug: file.replace(/\.md$/, ""),
    title: meta.title,
    description: meta.description ?? "",
    date: meta.date!,
    draft: meta.draft === "true",
    markdown: m[2]!.trim(),
  };
}

export function allPosts(): Post[] {
  let files: string[] = [];
  try {
    files = fs.readdirSync(DIR).filter((f) => /^[a-z0-9-]+\.md$/.test(f));
  } catch {
    return [];
  }
  return files
    .map(parse)
    .filter((p): p is Post => !!p)
    .sort((a, b) => b.date.localeCompare(a.date));
}

/** Posts readers can see: drafts only show on a local dev server. */
export function publishedPosts(): Post[] {
  const dev = process.env.NODE_ENV === "development";
  return allPosts().filter((p) => dev || !p.draft);
}

export function getPost(slug: string): Post | null {
  return publishedPosts().find((p) => p.slug === slug) ?? null;
}

export interface Heading {
  id: string;
  text: string;
  depth: 2 | 3;
}

export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/&[a-z]+;|&#\d+;/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "section"
  );
}

/**
 * Posts are written in this repository, so their HTML is trusted.
 * Section headings get ids, and the h2/h3 list comes back for the contents menu.
 */
export function renderPost(post: Post): { html: string; toc: Heading[] } {
  const toc: Heading[] = [];
  const used = new Map<string, number>();
  const md = new Marked({ gfm: true });
  md.use({
    renderer: {
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens);
        const text = inner.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"');
        const base = slugify(text);
        const n = used.get(base) ?? 0;
        used.set(base, n + 1);
        const id = n ? `${base}-${n + 1}` : base;
        if (depth === 2 || depth === 3) toc.push({ id, text, depth });
        return `<h${depth} id="${id}">${inner}</h${depth}>\n`;
      },
      // Links leave the post in a new tab, so readers keep their place. Jumps within the post stay put.
      link({ href, title, tokens }) {
        const inner = this.parser.parseInline(tokens);
        const t = title ? ` title="${title.replace(/"/g, "&quot;")}"` : "";
        const h = href.replace(/"/g, "%22");
        if (h.startsWith("#")) return `<a href="${h}"${t}>${inner}</a>`;
        return `<a href="${h}"${t} target="_blank" rel="noopener">${inner}</a>`;
      },
    },
  });
  const html = md.parse(post.markdown, { async: false }) as string;
  return { html, toc };
}

export function postHtml(post: Post): string {
  return renderPost(post).html;
}

export function formatPostDate(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}
