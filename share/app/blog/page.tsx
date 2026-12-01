import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SiteHeader } from "@/components/site-header";
import { formatPostDate, publishedPosts } from "@/lib/blog";

export const revalidate = 3600;

export const metadata: Metadata = {
  title: "Blog · Spool",
  description: "Making screen recordings people watch: demos, walkthroughs, scripts and sharing.",
  robots: { index: true, follow: true },
  alternates: { canonical: "/blog" },
};

export default function BlogIndex() {
  const posts = publishedPosts();
  if (posts.length === 0) notFound();
  return (
    <div className="lp">
      <SiteHeader home={false} />
      <main className="blog">
        <header className="blog-head">
          <p className="lp-eyebrow">Blog</p>
          <h1>Recordings people watch</h1>
          <p className="lp-sub">Demos, walkthroughs, scripts and sharing, from the people making Spool.</p>
        </header>
        <ol className="blog-list">
          {posts.map((p) => (
            <li key={p.slug}>
              <Link href={`/blog/${p.slug}`}>
                <h2>{p.title}</h2>
                {p.description && <p>{p.description}</p>}
                <time dateTime={p.date}>
                  {formatPostDate(p.date)}
                  {p.draft ? " · draft" : ""}
                </time>
              </Link>
            </li>
          ))}
        </ol>
      </main>
    </div>
  );
}
