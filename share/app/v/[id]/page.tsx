import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { GateForm } from "@/components/gate-form";
import { EyeOffIcon, LockIcon } from "@/components/icons";
import { Player } from "@/components/player";
import { resolveViewer } from "@/lib/access";
import { BrandMark, BrandStyle } from "@/components/brand";
import { getBrand, type Brand } from "@/lib/brand";
import { listComments, REACTIONS } from "@/lib/comments";
import { env } from "@/lib/env";
import { formatDate, formatDuration } from "@/lib/format";
import { cookieHeaderValue, pageBaseUrl } from "@/lib/page-context";
import { publicTagsFor } from "@/lib/tags";
import { jsonLdText, seoDescription, transcriptSections, videoJsonLd } from "@/lib/seo";
import { callToAction, hasViewerCaptions, isGated, isPublic } from "@/lib/videos";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

const access = cache(async (id: string) =>
  resolveViewer(id, await cookieHeaderValue()),
);

const GENERIC_TITLE = "Shared recording";

const brand = cache(getBrand);

/** Tab title and icon from the white-label settings. */
function branded(title: string, b: Brand): Metadata {
  return {
    title: b.name ? `${title} · ${b.name}` : title,
    ...(b.logo ? { icons: { icon: b.logo } } : {}),
  };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const [a, b] = await Promise.all([access(id), brand()]);
  if (a.state === "unavailable") return branded("Link not available", b);
  // Gated links (even once unlocked) and closed links never put the title or poster in tags.
  if (isGated(a.video) || (a.state === "ok" && a.linkClosed))
    return branded(GENERIC_TITLE, b);
  const { video } = a;
  const base = await pageBaseUrl();
  const pub = isPublic(video);
  const description = pub ? seoDescription(video) : undefined;
  return {
    ...branded(video.title, b),
    // Only public videos may be indexed; every other share page stays out of search and AI crawlers.
    robots: pub ? { index: true, follow: true } : { index: false, follow: false },
    ...(pub ? { description, alternates: { canonical: `${base}/v/${video.id}` } } : {}),
    openGraph: {
      title: video.title,
      description,
      type: "video.other",
      url: `${base}/v/${video.id}`,
      images: video.hasPoster
        ? [{ url: `${base}/api/v/${video.id}/poster` }]
        : undefined,
    },
  };
}

function expiryNote(expiresAt: string | null, now: number): string {
  if (!expiresAt) return "Private link";
  const days = Math.ceil((new Date(expiresAt).getTime() - now) / 86_400_000);
  if (days <= 0) return "Private link";
  return `Private link · expires ${days === 1 ? "within a day" : `in ${days} days`}`;
}

export default async function ViewerPage({ params }: Props) {
  const { id } = await params;
  const a = await access(id);
  if (a.state === "unavailable") notFound();

  const owner = env().ownerName;
  const b = await brand();

  if (a.state === "gated") {
    // Nothing about the video (title, poster, source) is rendered until the gate is passed.
    return (
      <main className="center">
        <BrandStyle b={b} />
        <div className="panel card">
          {(b.logo || b.name) && (
            <div className="gate-brand">
              <BrandMark b={b} />
            </div>
          )}
          <h1>
            {owner
              ? `${owner} shared a recording with you`
              : "A recording was shared with you"}
          </h1>
          <GateForm
            id={id}
            intro={
              a.needsPassword && a.needsEmail
                ? "Enter your email and the password to watch."
                : a.needsPassword
                  ? "Enter the password to watch."
                  : "Enter your email to watch."
            }
            needsPassword={a.needsPassword}
            needsEmail={a.needsEmail}
          />
        </div>
      </main>
    );
  }

  const { video } = a;
  const now = new Date().getTime();
  const pub = isPublic(video);
  const base = pub ? await pageBaseUrl() : "";
  const sections = pub && hasViewerCaptions(video) ? transcriptSections(video.captions ?? [], video.chapters ?? []) : [];
  const comments = video.allowComments ? await listComments(video.id) : [];
  // Only tags the owner marked public, only accepted moments, only on public videos.
  const topics = pub ? await publicTagsFor(video.id) : [];

  return (
    <>
      <BrandStyle b={b} />
      <header className="sharebar">
        <BrandMark b={b} />
        {owner ? (
          <>
            <strong>{owner}</strong>
            <span className="muted small">shared a recording with you</span>
          </>
        ) : (
          <span className="muted small">A recording shared with you</span>
        )}
        <span className="grow" />
        <span className="meta">
          <LockIcon size={14} />
          {pub ? "Public video" : expiryNote(video.expiresAt, now)}
        </span>
      </header>
      <main className="shell shell-wide">
        {a.isOwner && (
          <div className="notes">
            <p className="note">
              <EyeOffIcon />
              Your views are not counted.
            </p>
            {a.linkClosed && (
              <p className="note">
                <LockIcon />
                This link is off or expired. Only you can see this page.
              </p>
            )}
          </div>
        )}
        <Player
          id={video.id}
          title={video.title}
          subtitle={`${formatDuration(video.durationSec)} · recorded ${formatDate(video.createdAt)}`}
          durationSec={video.durationSec}
          width={video.width}
          height={video.height}
          hasPoster={video.hasPoster}
          allowComments={video.allowComments}
          canDownload={video.allowDownload || a.isOwner}
          track={!a.isOwner}
          reactions={REACTIONS}
          initialComments={comments}
          now={now}
          hasCaptions={hasViewerCaptions(video)}
          chapters={video.chapters ?? []}
          cta={callToAction(video)}
        />
        {topics.length > 0 && (
          <nav className="topics" aria-label="Topics in this video">
            {topics.map((t) => (
              <a key={t.id} className="topic" href={`#t=${t.moments[0] ?? 0}`} style={{ ["--tag" as string]: t.color }}>
                {t.name}
              </a>
            ))}
          </nav>
        )}
        {pub && sections.length > 0 && (
          <section className="transcript panel panel-pad" aria-labelledby="transcript-h">
            <h2 id="transcript-h">Transcript</h2>
            {sections.map((s, i) => (
              <div key={i} className="transcript-section">
                {s.title && <h3>{s.title}</h3>}
                {s.paragraphs.map((p, j) => (
                  <p key={j}>
                    <a className="timelink num" href={`#t=${Math.floor(p.at)}`}>
                      {formatDuration(p.at)}
                    </a>{" "}
                    {p.text}
                  </p>
                ))}
              </div>
            ))}
          </section>
        )}
        {pub && (
          <script
            type="application/ld+json"
            // jsonLdText escapes every "<", so the data can't close the script tag.
            dangerouslySetInnerHTML={{ __html: jsonLdText(videoJsonLd(video, base, b.name || owner || null, hasViewerCaptions(video), topics.map((t) => t.name))) }}
          />
        )}
      </main>
    </>
  );
}
