import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CompareTable } from "@/components/compare-table";
import { DownloadButton, SiteHeader } from "@/components/site-header";
import { getBrand, isBranded } from "@/lib/brand";
import { CHECKED, COMPARE_NOTE, COMPARISONS } from "@/lib/marketing";

export const dynamicParams = false;
export const revalidate = 3600;

export function generateStaticParams() {
  return COMPARISONS.map((c) => ({ slug: c.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const c = COMPARISONS.find((x) => x.slug === slug);
  if (!c) return {};
  return {
    title: `${c.title} · Spool`,
    description: c.description,
    robots: { index: true, follow: true },
    alternates: { canonical: `/vs/${c.slug}` },
    openGraph: { title: c.title, description: c.description, type: "article" },
  };
}

/** "Spool vs X": the facts side by side, and when each one is the better choice. */
export default async function Comparison({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const c = COMPARISONS.find((x) => x.slug === slug);
  // A white-labelled share site is a company's own video site, not a place for Spool marketing.
  if (!c || isBranded(await getBrand())) notFound();
  return (
    <div className="lp">
      <SiteHeader home={false} />
      <main className="blog">
        <article className="blog-post vs-page">
          <p className="blog-meta">
            <Link href="/#compare">Compare</Link> · prices checked {CHECKED}
          </p>
          <h1>{c.title}</h1>
          <p className="vs-summary">{c.summary}</p>

          <div className="vs-table-wrap">
            <table className="vs-table">
              <thead>
                <tr>
                  <th scope="col">
                    <span className="sr-only">Feature</span>
                  </th>
                  <th scope="col">{c.name}</th>
                  <th scope="col">Spool</th>
                </tr>
              </thead>
              <tbody>
                {c.rows.map(([label, them, us]) => (
                  <tr key={label}>
                    <th scope="row">{label}</th>
                    <td>{them}</td>
                    <td>{us}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="vs-choose">
            <div>
              <h2>Choose {c.name} if</h2>
              <ul>
                {c.them.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
            <div>
              <h2>Choose Spool if</h2>
              <ul>
                {c.us.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
          </div>

          <h2>Against the other options</h2>
          <CompareTable />
          <p className="lp-fine lp-compare-note">{COMPARE_NOTE}</p>
        </article>
        <section className="blog-cta">
          <h2>Try Spool</h2>
          <p className="lp-sub">Free for Mac. Polished recordings, shared from a site you own.</p>
          <DownloadButton />
        </section>
      </main>
    </div>
  );
}
