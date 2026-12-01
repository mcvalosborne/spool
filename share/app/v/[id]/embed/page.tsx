import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand";
import { Player } from "@/components/player";
import { resolveViewer } from "@/lib/access";
import { getBrand } from "@/lib/brand";
import { cookieHeaderValue } from "@/lib/page-context";
import { callToAction, hasViewerCaptions, isEmbeddable } from "@/lib/videos";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

// The player inside someone else's page. Search engines index the share page, not this one.
export const metadata: Metadata = { robots: { index: false, follow: true } };

/**
 * Embeddable player: just the video, for an iframe on another site. Works for open links
 * with no password or email gate (a gate can't work inside another site's frame).
 * next.config.ts lets this path, and only this path, be framed.
 */
export default async function EmbedPage({ params }: Props) {
  const { id } = await params;
  const a = await resolveViewer(id, await cookieHeaderValue());
  if (a.state === "unavailable") notFound();
  const b = await getBrand();
  if (!isEmbeddable(a.video)) {
    return (
      <main className="embed-page embed-blocked">
        <BrandStyle b={b} />
        <p>
          This video can&apos;t play here.{" "}
          <a href={`/v/${id}`} target="_blank" rel="noopener">
            Open it
          </a>
        </p>
      </main>
    );
  }
  const { video } = a;
  const isOwner = a.state === "ok" && a.isOwner;
  const now = new Date().getTime();
  return (
    <main className="embed-page">
      <BrandStyle b={b} />
      <Player
        id={video.id}
        title={video.title}
        subtitle=""
        durationSec={video.durationSec}
        width={video.width}
        height={video.height}
        hasPoster={video.hasPoster}
        allowComments={false}
        canDownload={false}
        track={!isOwner}
        reactions={[]}
        initialComments={[]}
        now={now}
        hasCaptions={hasViewerCaptions(video)}
        chapters={video.chapters ?? []}
        cta={callToAction(video)}
        embed
      />
    </main>
  );
}
