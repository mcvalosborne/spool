import type { Metadata } from "next";
import Link from "next/link";
import { FilmIcon } from "@/components/icons";
import { OwnerNav } from "@/components/owner-nav";
import {
  formatBytes,
  formatDate,
  formatDuration,
  formatPercent,
} from "@/lib/format";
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

/** `?folder=` value for videos that aren't in any folder. */
const NO_FOLDER = "-";

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireOwnerPage();
  const all = await listVideosWithStats();
  const picked = (await searchParams).folder;
  const current = typeof picked === "string" && picked ? picked : null;
  const folders = [...new Set(all.map((v) => v.video.folder).filter((f): f is string => !!f))].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: "base" }),
  );
  const unfiled = all.filter((v) => !v.video.folder).length;
  const videos =
    current === null
      ? all
      : all.filter((v) => (current === NO_FOLDER ? !v.video.folder : v.video.folder === current));
  const tabs: Array<{ label: string; href: string; count: number; on: boolean }> =
    folders.length === 0
      ? []
      : [
          { label: "All", href: "/dashboard", count: all.length, on: current === null },
          ...folders.map((f) => ({
            label: f,
            href: `/dashboard?folder=${encodeURIComponent(f)}`,
            count: all.filter((v) => v.video.folder === f).length,
            on: current === f,
          })),
          ...(unfiled > 0
            ? [{ label: "No folder", href: `/dashboard?folder=${NO_FOLDER}`, count: unfiled, on: current === NO_FOLDER }]
            : []),
        ];

  return (
    <main className="shell">
      <OwnerNav current="library" />

      <div className="section-head">
        <h1>{current && current !== NO_FOLDER ? current : current === NO_FOLDER ? "No folder" : "Library"}</h1>
        <p className="muted small num">
          {videos.length} {videos.length === 1 ? "recording" : "recordings"}
        </p>
      </div>

      {tabs.length > 0 && (
        <nav className="folder-tabs" aria-label="Folders">
          {tabs.map((t) => (
            <Link key={t.href} href={t.href} className={t.on ? "folder-tab on" : "folder-tab"} aria-current={t.on ? "page" : undefined}>
              {t.label}
              <span className="num">{t.count}</span>
            </Link>
          ))}
        </nav>
      )}

      {videos.length === 0 ? (
        <div className="panel empty">
          <p>No recordings yet.</p>
          <p className="small">
            Recordings you share from the Mac app show up here.
          </p>
        </div>
      ) : (
        <ul className="library">
          {videos.map(({ video, stats }) => {
            const status = linkStatus(video);
            return (
              <li key={video.id}>
                <Link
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
              </li>
            );
          })}
        </ul>
      )}

    </main>
  );
}
