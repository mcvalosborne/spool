import type { Metadata } from "next";
import { BrowserRecorder } from "@/components/browser-recorder";
import { OwnerNav } from "@/components/owner-nav";
import { env } from "@/lib/env";
import { listFolders } from "@/lib/folders";
import { requireOwnerPage } from "@/lib/page-context";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Record · Spool" };

export default async function RecordPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireOwnerPage();
  const folders = await listFolders();
  const picked = (await searchParams).folder;
  const folder = typeof picked === "string" && folders.includes(picked) ? picked : "";

  return (
    <main className="shell shell-narrow">
      <OwnerNav current="library" />
      <div className="section-head">
        <div>
          <h1>Record in your browser</h1>
          <p className="muted small">
            Record a screen, window or tab. It uploads to your library with the same link settings and viewer stats as
            the Mac app. For automatic zooms and editing, use the Mac app.
          </p>
        </div>
      </div>
      <BrowserRecorder folders={folders} folder={folder} maxBytes={env().maxUploadBytes} />
    </main>
  );
}
