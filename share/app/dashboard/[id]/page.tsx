import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckIcon, ExternalIcon } from "@/components/icons";
import { LinkSettings } from "@/components/link-settings";
import { PublicSettings } from "@/components/public-settings";
import { OwnerPreview } from "@/components/owner-preview";
import { FolderPicker } from "@/components/folder-picker";
import { listFolders } from "@/lib/folders";
import { getTranscriptionSettings, isTranscribing } from "@/lib/transcribe";
import { listProposals } from "@/lib/proposals";
import { CopyButton, DeleteCommentButton } from "@/components/owner-controls";
import { RetentionChart } from "@/components/retention-chart";
import { getRetention, listViewers } from "@/lib/analytics";
import { listComments } from "@/lib/comments";
import {
  formatBytes,
  formatDate,
  formatDateTime,
  formatDuration,
  formatPercent,
  formatRelative,
} from "@/lib/format";
import { isVideoId } from "@/lib/ids";
import { listSnippets, listTags, dedupeSnippets } from "@/lib/tags";
import { chapterRows, tagRows } from "@/lib/segments";
import { getAiSettings } from "@/lib/ai";
import { pageBaseUrl, requireOwnerPage } from "@/lib/page-context";
import {
  getVideoWithStats,
  hasViewerCaptions,
  isEmbeddable,
  linkStatus,
  shareUrl,
  type LinkStatus,
} from "@/lib/videos";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Insights · Spool" };

const STATUS_LABEL: Record<LinkStatus, string> = {
  active: "Link on",
  revoked: "Link off",
  expired: "Expired",
  processing: "Uploading",
};

export default async function VideoInsightsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireOwnerPage();
  const { id } = await params;
  const found = isVideoId(id) ? await getVideoWithStats(id) : null;
  if (!found) notFound();
  const { video, stats } = found;
  // Clear repeats left by tagging runs that overlapped.
  await dedupeSnippets(video.id);

  const [retention, viewers, comments, base, tags, snippets, ai] = await Promise.all([
    getRetention(video),
    listViewers(id),
    listComments(id),
    pageBaseUrl(),
    listTags(),
    listSnippets({ videoId: id }),
    getAiSettings(),
  ]);
  const folders = await listFolders();
  const transcription = await getTranscriptionSettings();
  const now = new Date().getTime();
  const status = linkStatus(video);
  const link = shareUrl(base, video.id);
  const dash = "–";

  return (
    <main className="shell shell-wide">
      <header className="topbar">
        <nav className="crumbs" aria-label="Breadcrumb">
          <Link href="/dashboard">Library</Link>
          <span aria-hidden="true" className="muted">
            /
          </span>
          <span className="here">{video.title}</span>
        </nav>
        <div className="row">
          <CopyButton text={link} />
          <a
            className="btn btn-sm"
            href={`/v/${video.id}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <ExternalIcon />
            Open
          </a>
        </div>
      </header>

      <div className="row" style={{ marginBottom: 14 }}>
        <span className={`badge badge-${status}`}>{STATUS_LABEL[status]}</span>
        <span className="muted small num">
          {formatDuration(video.durationSec)} · {formatBytes(video.sizeBytes)} ·
          recorded {formatDate(video.createdAt)}
        </span>
        <FolderPicker id={video.id} folder={video.folder} folders={folders} />
      </div>

      <h1 className="sr-only">{video.title}</h1>
      <dl className="tiles">
        <div className="panel tile">
          <dt>Views</dt>
          <dd>{stats.views}</dd>
        </div>
        <div className="panel tile">
          <dt>People</dt>
          <dd>{stats.uniqueViewers}</dd>
        </div>
        <div className="panel tile">
          <dt>Average watched</dt>
          <dd>
            {stats.views > 0 ? formatPercent(stats.avgPercentWatched) : dash}
          </dd>
        </div>
        <div className="panel tile">
          <dt>Watched to the end</dt>
          <dd>
            {stats.views > 0 ? formatPercent(stats.completionRate) : dash}
          </dd>
        </div>
        {video.ctaLabel && video.ctaUrl && (
          <div className="panel tile">
            <dt>Clicked &ldquo;{video.ctaLabel}&rdquo;</dt>
            <dd>{stats.ctaClicks}</dd>
          </div>
        )}
      </dl>

      <section className="section" aria-labelledby="preview-h">
        <h2 id="preview-h" className="sr-only">
          The video
        </h2>
        <OwnerPreview
          id={video.id}
          title={video.title}
          width={video.width}
          height={video.height}
          hasPoster={video.hasPoster}
          captions={video.captions ?? []}
          chapters={video.chapters ?? []}
          durationSec={video.durationSec}
          aiReady={ai.hasKey}
          transcriber={transcription.hasKey ? (transcription.provider === "openai" ? "OpenAI" : "AssemblyAI") : null}
          transcribing={await isTranscribing(video.id)}
          ideas={(await listProposals())
            .filter((p) => p.videos.includes(video.id))
            .map((p) => ({ id: p.id, name: p.name, description: p.description }))}
          tags={tags.map((t) => ({ id: t.id, name: t.name, color: t.color }))}
          snippets={snippets.map((s) => ({
            id: s.id,
            tagId: s.tagId,
            startSec: s.startSec,
            endSec: s.endSec,
            quote: s.quote,
            note: s.note,
            status: s.status,
            source: s.source,
          }))}
        />
      </section>

      <section className="section" aria-labelledby="retention-h">
        <div className="section-head">
          <h2 id="retention-h">Where people stop watching</h2>
          <p className="muted small">
            Share of viewers watching at each point. Dots are comments.
          </p>
        </div>
        <div className="panel panel-pad">
          {retention.sessions === 0 ? (
            <p className="empty">
              No views yet. The chart fills in once someone watches.
            </p>
          ) : (
            <RetentionChart
              buckets={retention.buckets}
              bucketSec={retention.bucketSec}
              sessions={retention.sessions}
              durationSec={video.durationSec}
              markers={comments
                .filter((c) => c.atSec !== null)
                .map((c) => ({
                  id: c.id,
                  atSec: c.atSec ?? 0,
                  label: `${c.name} at ${formatDuration(c.atSec ?? 0)}${c.kind === "reaction" ? ` ${c.body}` : ""}`,
                }))}
            />
          )}
        </div>
      </section>

      {(() => {
        const commentTimes = comments.filter((c) => c.atSec !== null).map((c) => c.atSec ?? 0);
        const byChapter = chapterRows(retention, video.durationSec, video.chapters ?? [], commentTimes);
        const byTag = tagRows(retention, snippets);
        if (byChapter.length === 0 && byTag.length === 0) return null;
        const tagInfo = new Map(tags.map((t) => [t.id, t]));
        const pct = (v: number | null) => (v === null ? dash : formatPercent(v));
        return (
          <section className="section" aria-labelledby="segments-h">
            <div className="section-head">
              <h2 id="segments-h">By chapter and topic</h2>
              <p className="muted small">
                {retention.sessions === 0 ? "Fills in once someone watches." : `From ${retention.sessions} viewing ${retention.sessions === 1 ? "session" : "sessions"}.`}
              </p>
            </div>
            <div className="split-even">
              {byChapter.length > 0 && (
                <div className="panel table-wrap">
                  <table className="data">
                    <thead>
                      <tr>
                        <th scope="col">Chapter</th>
                        <th scope="col">Reached</th>
                        <th scope="col">Left during</th>
                        <th scope="col">Comments</th>
                      </tr>
                    </thead>
                    <tbody>
                      {byChapter.map((c) => (
                        <tr key={c.startSec}>
                          <td>
                            <span className="num muted">{formatDuration(c.startSec)}</span> {c.title}
                          </td>
                          <td className="num">{pct(c.reached)}</td>
                          <td className="num">{pct(c.left)}</td>
                          <td className="num">{c.comments}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {byTag.length > 0 && (
                <div className="panel table-wrap">
                  <table className="data">
                    <thead>
                      <tr>
                        <th scope="col">Topic</th>
                        <th scope="col">Moments</th>
                        <th scope="col">Still watching</th>
                      </tr>
                    </thead>
                    <tbody>
                      {byTag.map((t) => (
                        <tr key={t.tagId}>
                          <td>
                            <span className="tag-chip" style={{ ["--tag" as string]: tagInfo.get(t.tagId)?.color ?? "#8b8f98" }}>
                              {tagInfo.get(t.tagId)?.name ?? "Tag"}
                            </span>
                          </td>
                          <td className="num">{t.moments}</td>
                          <td className="num">{pct(t.watching)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        );
      })()}

      <div className="split section">
        <div>
          <section aria-labelledby="viewers-h">
            <div className="section-head">
              <h2 id="viewers-h">Who watched</h2>
            </div>
            <div className="panel table-wrap">
              {viewers.length === 0 ? (
                <p className="empty">Nobody has watched yet.</p>
              ) : (
                <table className="data">
                  <thead>
                    <tr>
                      <th scope="col">When</th>
                      <th scope="col">Who</th>
                      <th scope="col">Where</th>
                      <th scope="col">Device</th>
                      <th scope="col" className="right">
                        Watched
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {viewers.map((v) => (
                      <tr key={v.sessionId}>
                        <td title={formatDateTime(v.firstSeen)}>
                          {formatRelative(v.firstSeen, now)}
                        </td>
                        <td className={v.email ? undefined : "muted"}>
                          {v.email ?? "Anonymous"}
                          {v.email && v.emailVerified && (
                            <span className="verified" title="Email confirmed with a one-time code">
                              <CheckIcon size={12} />
                              verified
                            </span>
                          )}
                        </td>
                        <td>
                          {[v.city, v.country].filter(Boolean).join(", ") ||
                            dash}
                        </td>
                        <td>
                          {[v.browser, v.os].filter(Boolean).join(" · ") ||
                            v.device ||
                            dash}
                        </td>
                        <td className="right num">
                          <span className="meter" aria-hidden="true">
                            <i
                              style={{ width: formatPercent(v.percentWatched) }}
                            />
                          </span>
                          {formatPercent(v.percentWatched)}
                          {v.ctaClicked && (
                            <span className="verified" title="Pressed the button under the video">
                              clicked
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>

          <section className="section" aria-labelledby="comments-h">
            <div className="section-head">
              <h2 id="comments-h">Comments and reactions</h2>
            </div>
            <div className="panel panel-pad">
              {comments.length === 0 ? (
                <p className="empty">No comments yet.</p>
              ) : (
                <ul className="comments">
                  {comments.map((c) => (
                    <li key={c.id} className="comment comment-row">
                      <div>
                        <div className="comment-meta">
                          <strong>{c.name}</strong>
                          {c.atSec !== null && (
                            <span className="num">
                              at {formatDuration(c.atSec)}
                            </span>
                          )}
                          <span>{formatRelative(c.createdAt, now)}</span>
                          {c.kind === "reaction" && <span>reaction</span>}
                        </div>
                        <p className="comment-body">{c.body}</p>
                      </div>
                      <DeleteCommentButton
                        videoId={video.id}
                        commentId={c.id}
                        who={c.name}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </div>

        <section aria-labelledby="settings-h">
          <div className="section-head">
            <h2 id="settings-h">Link settings</h2>
          </div>
          <LinkSettings
            key={`${video.title}|${video.expiresAt}|${video.passwordHash ? 1 : 0}|${video.requireEmail}|${video.allowComments}|${video.allowDownload}|${video.revoked}|${video.ctaLabel}|${video.ctaUrl}`}
            value={{
              id: video.id,
              title: video.title,
              hasPassword: !!video.passwordHash,
              expiresOn: video.expiresAt ? video.expiresAt.slice(0, 10) : "",
              requireEmail: video.requireEmail,
              allowComments: video.allowComments,
              allowDownload: video.allowDownload,
              revoked: video.revoked,
              ctaLabel: video.ctaLabel ?? "",
              ctaUrl: video.ctaUrl ?? "",
            }}
          />
          <div className="linkbox" style={{ marginTop: 12 }}>
            <code>{link}</code>
          </div>
        </section>

        <section aria-labelledby="public-h">
          <div className="section-head">
            <h2 id="public-h">Public and embed</h2>
          </div>
          <PublicSettings
            key={`${video.public}|${video.description}|${isEmbeddable(video)}`}
            value={{
              id: video.id,
              public: video.public,
              description: video.description ?? "",
              embeddable: isEmbeddable(video),
              hasTranscript: hasViewerCaptions(video),
            }}
          />
        </section>
      </div>
    </main>
  );
}
