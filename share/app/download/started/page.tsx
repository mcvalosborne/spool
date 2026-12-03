import type { Metadata } from "next";
import Link from "next/link";
import { StartDownload } from "@/components/start-download";
import { getRepoInfo } from "@/lib/github";
import { TIP_URL } from "@/lib/marketing";

export const metadata: Metadata = {
  title: "Downloading Spool",
  robots: { index: false },
};

/** The "Download for Mac" buttons land here: the download starts, and the page says what to do next. */
export default async function DownloadStarted() {
  const repo = await getRepoInfo();
  return (
    <main className="thanks">
      <StartDownload />
      <div className="thanks-hero">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/landing/app-icon.png" alt="The Spool icon" width={120} height={120} />
      </div>

      <h1>Your download has started.</h1>
      <p className="thanks-lead">
        Didn&apos;t start? <a href="/download">Download Spool again</a>.
      </p>

      <ol className="dl-steps">
        <li>
          <strong>Open Spool.dmg</strong> from your Downloads folder.
        </li>
        <li>
          <strong>Drag Spool into Applications</strong>, then open it from there.
        </li>
        <li>
          <strong>Allow screen recording</strong> when macOS asks. Spool can&apos;t record without it.
        </li>
      </ol>

      {TIP_URL && (
        <div className="dl-tip">
          <div>
            <h2>Spool is free.</h2>
            <p className="muted">
              No subscription, no watermark, no account. If it saves you a subscription, you can
              chip in what you like. Nothing is locked behind it.
            </p>
          </div>
          <a className="btn btn-primary" href="/tip">
            Chip in
          </a>
        </div>
      )}

      {repo && (
        <p className="muted thanks-small">
          Like open source? <a href={repo.url}>Star Spool on GitHub</a>.
        </p>
      )}
      <p className="thanks-back">
        <Link href="/">← Back to Spool</Link>
      </p>
    </main>
  );
}
