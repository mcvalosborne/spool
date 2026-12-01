import { emailMode } from "./email";
import { isVideoId } from "./ids";
import { isOwnerToken, OWNER_COOKIE, parseCookies, readViewerToken, viewerCookieName } from "./session";
import { getVideo, isAvailable, isGated, type Video } from "./videos";

export type ViewerAccess =
  | { state: "unavailable" }
  | { state: "gated"; video: Video; needsPassword: boolean; needsEmail: boolean }
  | {
      state: "ok";
      video: Video;
      isOwner: boolean;
      /** email given at the gate, when the link requires one */
      email: string | null;
      /** true when that email was proven with a one-time code */
      emailVerified: boolean;
      /** true when only the owner can see this (link revoked or expired) */
      linkClosed: boolean;
    };

/**
 * The single gate every viewer route and the viewer page go through.
 * Missing, unfinished, revoked and expired all collapse into "unavailable".
 * The signed-in owner can always preview their own finished videos.
 */
export async function resolveViewer(id: string, cookieHeaderValue: string | null | undefined): Promise<ViewerAccess> {
  if (!isVideoId(id)) return { state: "unavailable" };
  const video = await getVideo(id);
  if (!video || video.status !== "ready") return { state: "unavailable" };

  const cookies = parseCookies(cookieHeaderValue);
  const isOwner = isOwnerToken(cookies[OWNER_COOKIE]);
  const available = isAvailable(video);
  if (isOwner) return { state: "ok", video, isOwner: true, email: null, emailVerified: false, linkClosed: !available };
  if (!available) return { state: "unavailable" };
  if (!isGated(video)) return { state: "ok", video, isOwner: false, email: null, emailVerified: false, linkClosed: false };

  const unlocked = readViewerToken(cookies[viewerCookieName(id)], id, video.passwordHash);
  // With a mail sender configured, an email only counts once it was proven with a code.
  const emailOk = !video.requireEmail || (!!unlocked?.email && (unlocked.emailVerified || emailMode() === "off"));
  if (unlocked && emailOk) {
    return {
      state: "ok",
      video,
      isOwner: false,
      email: unlocked.email,
      emailVerified: unlocked.emailVerified,
      linkClosed: false,
    };
  }
  return { state: "gated", video, needsPassword: !!video.passwordHash, needsEmail: video.requireEmail };
}
