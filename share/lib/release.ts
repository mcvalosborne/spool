import { storage } from "@/lib/storage";

/** Where `mac/release.sh` puts the notarised app and its update feed in the bucket. */
export const RELEASE_DMG_KEY = "releases/Spool.dmg";
export const RELEASE_APPCAST_KEY = "releases/appcast.xml";

/** The release's version from appcast.xml, e.g. "0.5.4", or null if it can't be read. */
export function parseAppcastVersion(xml: string): string | null {
  const m = xml.match(/<sparkle:shortVersionString>\s*([0-9][0-9A-Za-z.\-]{0,31})\s*<\/sparkle:shortVersionString>/);
  return m ? m[1]! : null;
}

/**
 * The file name the browser saves the download under. A version in the name stops an old
 * "Spool.dmg" in Downloads from being mistaken for the new one ("Spool (1).dmg").
 */
export function dmgFileName(version: string | null): string {
  return version ? `Spool-${version}.dmg` : "Spool.dmg";
}

/** Reads the current release version from the bucket's appcast. Cached for five minutes. */
export async function currentReleaseVersion(): Promise<string | null> {
  try {
    const store = await storage();
    if (store.kind !== "s3") return null;
    const url = await store.presignDownload(RELEASE_APPCAST_KEY, { expiresSec: 300, contentType: "application/xml" });
    if (!url) return null;
    const r = await fetch(url, { next: { revalidate: 300 }, signal: AbortSignal.timeout(3000) });
    if (!r.ok) return null;
    return parseAppcastVersion(await r.text());
  } catch {
    return null;
  }
}
