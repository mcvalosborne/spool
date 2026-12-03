import { storage } from "@/lib/storage";
import { RELEASE_DMG_KEY, currentReleaseVersion, dmgFileName } from "@/lib/release";

export const dynamic = "force-dynamic";

/**
 * "Download for Mac": a short-lived signed link to the notarised app in the
 * private bucket, saved as Spool-<version>.dmg. The local driver has no release to serve.
 */
export async function GET() {
  const store = await storage();
  if (store.kind !== "s3")
    return new Response("The Mac app is not available here.", { status: 404 });
  const url = await store.presignDownload(RELEASE_DMG_KEY, {
    expiresSec: 600,
    contentType: "application/x-apple-diskimage",
    downloadName: dmgFileName(await currentReleaseVersion()),
  });
  if (!url)
    return new Response("The Mac app is not available here.", { status: 404 });
  return new Response(null, {
    status: 302,
    headers: { Location: url, "Cache-Control": "no-store" },
  });
}
