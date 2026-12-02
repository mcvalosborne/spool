import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DownloadButton, SiteHeader } from "@/components/site-header";
import { BlogToc } from "@/components/blog-toc";
import {
  formatPostDate,
  getPost,
  publishedPosts,
  renderPost,
} from "@/lib/blog";

export const revalidate = 3600;
export const dynamicParams = false;

export function generateStaticParams() {
  return publishedPosts().map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const post = getPost((await params).slug);
  if (!post) return {};
  return {
    title: `${post.title} · Spool`,
    description: post.description,
    robots: post.draft
      ? { index: false, follow: false }
      : { index: true, follow: true },
    alternates: { canonical: `/blog/${post.slug}` },
    openGraph: {
      title: post.title,
      description: post.description,
      type: "article",
      publishedTime: post.date,
    },
  };
}

export default async function BlogPost({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const post = getPost((await params).slug);
  if (!post) notFound();
  const { html, toc } = renderPost(post);
  const withToc = toc.length >= 3;
  return (
    <div className="lp">
      <SiteHeader home={false} />
      <main className={withToc ? "blog blog-with-toc" : "blog"}>
        <div className="blog-layout">
          <article className="blog-post" id="top">
            <p className="blog-meta">
              <Link href="/blog">Blog</Link> ·{" "}
              <time dateTime={post.date}>{formatPostDate(post.date)}</time>
              {post.draft && (
                <span className="blog-draft">
                  Draft, only on your dev server
                </span>
              )}
            </p>
            <h1>{post.title}</h1>
            {withToc && <BlogToc toc={toc} inline />}
            <div
              className="blog-body"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          </article>
          {withToc && (
            <aside className="blog-aside">
              <BlogToc toc={toc} />
            </aside>
          )}
          <section className="blog-cta">
            <h2>Try Spool</h2>
            <p className="lp-sub">
              Polished screen recordings on your Mac, shared from a site you
              own.
            </p>
            <DownloadButton />
          </section>
        </div>
      </main>
    </div>
  );
}
