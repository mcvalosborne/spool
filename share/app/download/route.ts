import { storage } from "@/lib/storage";

export const dynamic = "force-dynamic";

/** Where the notarised Mac app lives in the bucket. Upload a new build here to release it. */
const RELEASE_KEY = "releases/Spool.dmg";

/**
 * "Download for Mac": a short-lived signed link to the notarised app in the
 * private bucket. The local driver has no release to serve.
 */
export async function GET() {
  const store = await storage();
  const url =
    store.kind === "s3"
      ? await store.presignDownload(RELEASE_KEY, {
          expiresSec: 600,
          contentType: "application/x-apple-diskimage",
          downloadName: "Spool.dmg",
        })
      : null;
  if (!url)
    return new Response("The Mac app is not available here.", { status: 404 });
  return new Response(null, {
    status: 302,
    headers: { Location: url, "Cache-Control": "no-store" },
  });
}
