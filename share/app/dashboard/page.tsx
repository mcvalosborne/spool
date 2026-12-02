import type { Metadata } from "next";
import Link from "next/link";
import { DraggableVideo, FolderSidebar, NO_FOLDER } from "@/components/folder-sidebar";
import { FilmIcon, RecordIcon } from "@/components/icons";
import { OwnerNav } from "@/components/owner-nav";
import {
  formatBytes,
  formatDate,
  formatDuration,
  formatPercent,
} from "@/lib/format";
import { listFolders } from "@/lib/folders";
import { libraryTagSummary, listTags } from "@/lib/tags";
import { requireOwnerPage } from "@/lib/page-context";
import { linkStatus, listVideosWithStats, type LinkStatus } from "@/lib/videos";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Library · Spool" };

const STATUS_LABEL: Record<LinkStatus, string> = {
  active: "Link on",
  revoked: "Link off",
  expired: "Expired",
  processing: "Uploading",
};

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireOwnerPage();
  const [all, names, tagList, tagSummary] = await Promise.all([
    listVideosWithStats(),
    listFolders(),
    listTags(),
    libraryTagSummary(),
  ]);
  const tagById = new Map(tagList.map((t) => [t.id, t]));
  const picked = (await searchParams).folder;
  const current = typeof picked === "string" && picked ? picked : null;
  const folders = names.map((name) => ({ name, count: all.filter((v) => v.video.folder === name).length }));
  const unfiled = all.filter((v) => !v.video.folder).length;
  const videos =
    current === null
      ? all
      : all.filter((v) => (current === NO_FOLDER ? !v.video.folder : v.video.folder === current));
  const recordHref = current && current !== NO_FOLDER ? `/dashboard/record?folder=${encodeURIComponent(current)}` : "/dashboard/record";

  return (
    <main className="shell shell-lib">
      <OwnerNav current="library" />

      <div className="lib-layout">
        <FolderSidebar folders={folders} total={all.length} unfiled={unfiled} current={current} />
        <div className="lib-main">
      <div className="section-head">
        <div>
          <h1>{current && current !== NO_FOLDER ? current : current === NO_FOLDER ? "No folder" : "Library"}</h1>
          <p className="muted small num">
            {videos.length} {videos.length === 1 ? "recording" : "recordings"}
          </p>
        </div>
        <Link href={recordHref} className="btn btn-primary btn-sm">
          <RecordIcon size={15} />
          Record
        </Link>
      </div>

      {videos.length === 0 ? (
        <div className="panel empty">
          {all.length === 0 ? (
            <>
              <p>No recordings yet.</p>
              <p className="small">
                Recordings you share from the Mac app show up here. You can also <Link href={recordHref}>record in your browser</Link>.
              </p>
            </>
          ) : (
            <>
              <p>Nothing in this folder yet.</p>
              <p className="small">Drag recordings onto it in the sidebar, or <Link href={recordHref}>record one here</Link>.</p>
            </>
          )}
        </div>
      ) : (
        <ul className="library">
          {videos.map(({ video, stats }) => {
            const status = linkStatus(video);
            return (
              <DraggableVideo key={video.id} id={video.id}>
                <Link
                  draggable={false}
                  href={`/dashboard/${video.id}`}
                  className="panel lib-item"
                >
                  <div className="thumb">
                    {video.hasPoster && video.status === "ready" ? (
                      // eslint-disable-next-line @next/next/no-img-element -- cookie-gated route, not optimisable
                      <img
                        src={`/api/v/${video.id}/poster`}
                        alt=""
                        loading="lazy"
                        draggable={false}
                      />
                    ) : (
                      <FilmIcon size={22} />
                    )}
                    <span className="dur">
                      {formatDuration(video.durationSec)}
                    </span>
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <p className="lib-title">{video.title}</p>
                    <p className="lib-sub num">
                      {formatBytes(video.sizeBytes)} ·{" "}
                      {formatDate(video.createdAt)}
                    </p>
                    <p style={{ marginTop: 6 }}>
                      <span className={`badge badge-${status}`}>
                        {STATUS_LABEL[status]}
                      </span>
                      {video.folder && current === null ? (
                        <span className="folder-chip">{video.folder}</span>
                      ) : null}
                    </p>
                    <LibraryTags summary={tagSummary.get(video.id)} tagById={tagById} />
                  </div>
                  <dl className="lib-stats">
                    <div>
                      <dt>Views</dt>
                      <dd>{stats.views}</dd>
                    </div>
                    <div>
                      <dt>People</dt>
                      <dd>{stats.uniqueViewers}</dd>
                    </div>
                    <div>
                      <dt>Avg watched</dt>
                      <dd>
                        {stats.views > 0
                          ? formatPercent(stats.avgPercentWatched)
                          : "–"}
                      </dd>
                    </div>
                    <div>
                      <dt>Comments</dt>
                      <dd>{stats.comments}</dd>
                    </div>
                  </dl>
                </Link>
              </DraggableVideo>
            );
          })}
        </ul>
      )}
        </div>
      </div>
    </main>
  );
}

/** The tags on one recording, most-used first, and how many suggestions wait for review. */
function LibraryTags({
  summary,
  tagById,
}: {
  summary: { tags: Array<{ tagId: string; count: number }>; toReview: number } | undefined;
  tagById: Map<string, { name: string; color: string }>;
}) {
  if (!summary) return null;
  const shown = summary.tags.filter((t) => tagById.has(t.tagId));
  if (shown.length === 0 && summary.toReview === 0) return null;
  return (
    <p className="lib-tags">
      {shown.slice(0, 4).map((t) => {
        const tag = tagById.get(t.tagId)!;
        return (
          <span key={t.tagId} className="lib-tag" style={{ ["--tag" as string]: tag.color }} title={`${t.count} ${t.count === 1 ? "moment" : "moments"}`}>
            {tag.name}
          </span>
        );
      })}
      {shown.length > 4 && <span className="lib-tag-more small muted">+{shown.length - 4}</span>}
      {summary.toReview > 0 && <span className="lib-tag-review small">{summary.toReview} to review</span>}
    </p>
  );
}
