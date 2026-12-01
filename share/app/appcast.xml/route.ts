import { storage } from "@/lib/storage";

export const dynamic = "force-dynamic";

/**
 * The Mac app's update feed (Sparkle reads it once a day). `mac/release.sh`
 * uploads it to the bucket next to releases/Spool.dmg; this hands out a
 * short-lived signed link to it.
 */
export async function GET() {
  const store = await storage();
  const url =
    store.kind === "s3"
      ? await store.presignDownload("releases/appcast.xml", {
          expiresSec: 300,
          contentType: "application/xml",
          downloadName: "appcast.xml",
        })
      : null;
  if (!url) return new Response("No update feed here.", { status: 404 });
  return new Response(null, {
    status: 302,
    headers: { Location: url, "Cache-Control": "no-store" },
  });
}
