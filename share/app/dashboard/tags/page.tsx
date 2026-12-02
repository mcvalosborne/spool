import type { Metadata } from "next";
import Link from "next/link";
import { OwnerNav } from "@/components/owner-nav";
import { ProposalPanel } from "@/components/proposal-panel";
import { TagManager } from "@/components/tag-manager";
import { getAiSettings } from "@/lib/ai";
import { listProposals } from "@/lib/proposals";
import { formatDuration } from "@/lib/format";
import { requireOwnerPage } from "@/lib/page-context";
import { isTagId, listSnippets, listTags, tagMatrix, dedupeSnippets } from "@/lib/tags";
import { listReadyVideos } from "@/lib/videos";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tags · Spool" };

export default async function TagsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireOwnerPage();
  const sp = await searchParams;
  await dedupeSnippets();
  const [tags, matrix, videos, proposals, ai] = await Promise.all([
    listTags(),
    tagMatrix(),
    listReadyVideos(),
    listProposals(),
    getAiSettings(),
  ]);
  const picked = typeof sp.tag === "string" && isTagId(sp.tag) ? tags.find((t) => t.id === sp.tag) : undefined;
  const moments = picked ? await listSnippets({ tagId: picked.id }) : [];

  const title = new Map(videos.map((v) => [v.id, v.title]));
  const count = new Map(matrix.map((m) => [`${m.videoId}:${m.tagId}`, m.count]));
  const pending = new Map(matrix.map((m) => [`${m.videoId}:${m.tagId}`, m.pending]));
  const tagged = videos.filter((v) =>
    tags.some((t) => (count.get(`${v.id}:${t.id}`) ?? 0) + (pending.get(`${v.id}:${t.id}`) ?? 0) > 0),
  );
  const toReview = matrix.reduce((n, m) => n + m.pending, 0);
  const max = Math.max(1, ...matrix.map((m) => m.count));

  return (
    <main className="shell">
      <OwnerNav current="tags" />
      <div className="section-head">
        <h1>Tags</h1>
        <p className="muted small">Spool suggests tags from your transcripts. Keep the useful ones and see where each theme comes up.</p>
      </div>

      <ProposalPanel
        aiReady={ai.hasKey}
        proposals={proposals.map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description,
          source: p.source,
          videos: p.videos.flatMap((id) => (title.has(id) ? [{ id, title: title.get(id)! }] : [])),
        }))}
      />

      <section className="section" aria-labelledby="yours-h">
        <div className="section-head">
          <h2 id="yours-h">Your tags</h2>
        </div>
        <TagManager tags={tags} />
      </section>

      {tags.length > 0 && tagged.length === 0 && (
        <div className="panel empty tag-empty">
          <p>No tagged moments yet.</p>
          <p className="small">
            Moments get tagged as new videos arrive: on your Mac, or with your AI key. You can also select lines in a
            video&apos;s transcript, or ask Claude through the MCP connector.
          </p>
        </div>
      )}

      {tagged.length > 0 && (
        <section className="section" aria-labelledby="grid-h">
          <div className="section-head">
            <h2 id="grid-h">Where tags come up</h2>
            {toReview > 0 && (
              <span className="small muted">
                <span className="cell-pending-key">+N</span> = suggested moments waiting on that video&apos;s page
              </span>
            )}
          </div>
          <div className="panel tag-grid-wrap">
            <table className="tag-grid">
              <thead>
                <tr>
                  <th scope="col">Video</th>
                  {tags.map((t) => (
                    <th key={t.id} scope="col">
                      <Link href={`/dashboard/tags?tag=${t.id}#moments`} className={picked?.id === t.id ? "on" : undefined}>
                        <span className="dot" style={{ background: t.color }} />
                        {t.name}
                      </Link>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tagged.map((v) => (
                  <tr key={v.id}>
                    <th scope="row">
                      <Link href={`/dashboard/${v.id}#tags`}>{v.title}</Link>
                    </th>
                    {tags.map((t) => {
                      const n = count.get(`${v.id}:${t.id}`) ?? 0;
                      const wait = pending.get(`${v.id}:${t.id}`) ?? 0;
                      return (
                        <td key={t.id}>
                          {n === 0 && wait > 0 ? (
                            <Link href={`/dashboard/${v.id}#tags`} className="cell cell-pending num" title={`${wait} to review`}>
                              +{wait}
                            </Link>
                          ) : n > 0 ? (
                            <span
                              className="cell num"
                              style={{ background: `color-mix(in srgb, ${t.color} ${Math.round(25 + (n / max) * 65)}%, transparent)` }}
                              title={`${n} ${t.name} ${n === 1 ? "moment" : "moments"}`}
                            >
                              {n}
                            </span>
                          ) : (
                            <span className="cell empty-cell" aria-label="none" />
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {picked && (
        <section className="section" id="moments" aria-labelledby="moments-h">
          <div className="section-head">
            <h2 id="moments-h">
              <span className="dot" style={{ background: picked.color }} /> {picked.name}
            </h2>
            <Link href="/dashboard/tags" className="small muted">
              Close
            </Link>
          </div>
          {moments.length === 0 ? (
            <div className="panel empty">
              <p className="small">No moments use this tag yet.</p>
            </div>
          ) : (
            <ul className="panel moment-list">
              {moments.map((m) => (
                <li key={m.id}>
                  <a className="num moment-time" href={`/v/${m.videoId}?t=${Math.floor(m.startSec)}`} target="_blank" rel="noopener noreferrer">
                    {formatDuration(m.startSec)}
                  </a>
                  <div>
                    <p className="moment-quote">&ldquo;{m.quote || "…"}&rdquo;</p>
                    <p className="small muted">
                      <Link href={`/dashboard/${m.videoId}#tags`}>{title.get(m.videoId) ?? "Video"}</Link>
                      {m.status === "suggested" && <span className="badge badge-suggested">To review</span>}
                      {m.note && ` · ${m.note}`}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </main>
  );
}
