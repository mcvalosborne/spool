import { after } from "next/server";
import { autoTagIfEnabled } from "./ai";
import { getRetention, listViewers } from "./analytics";
import { deleteComment, listComments } from "./comments";
import { baseUrl, fail, json, readJson } from "./http";
import { isVideoId } from "./ids";
import { getBrand } from "./brand";
import { env } from "./env";
import { embedCode } from "./seo";
import { publicTagsFor } from "./tags";
import {
  deleteVideo,
  embedUrl,
  getVideo,
  getVideoWithStats,
  isEmbeddable,
  isPublic,
  patchVideoSchema,
  toApiVideo,
  updateVideo,
} from "./videos";

/** Shared by the bearer-token API (/api/v1) and the cookie-authenticated dashboard (/api/owner). Auth happens in the route. */

const notFound = () => fail(404, "not_found", "No such video.");

export async function getVideoDetail(req: Request, id: string): Promise<Response> {
  if (!isVideoId(id)) return notFound();
  const found = await getVideoWithStats(id);
  if (!found) return notFound();
  const [retention, viewers, comments] = await Promise.all([
    getRetention(found.video),
    listViewers(id),
    listComments(id),
  ]);
  return json({ ...toApiVideo(found.video, found.stats, baseUrl(req)), retention, viewers, comments });
}

export async function patchVideo(req: Request, id: string): Promise<Response> {
  if (!isVideoId(id)) return notFound();
  // Captions for a long video run to a few hundred kilobytes.
  const body = await readJson(req, patchVideoSchema, 2 * 1024 * 1024);
  if (!body.ok) return body.response;
  const updated = await updateVideo(id, body.data);
  if (!updated) return notFound();
  // New captions: tag the video with the owner's AI key, after the response, if they turned that on.
  if (body.data.captions?.length) {
    try {
      after(() => autoTagIfEnabled(id));
    } catch {
      // Outside a Next request (tests, scripts): run it without waiting.
      void autoTagIfEnabled(id);
    }
  }
  const found = await getVideoWithStats(id);
  return json(toApiVideo(found!.video, found!.stats, baseUrl(req)));
}

export async function removeVideo(id: string): Promise<Response> {
  if (!isVideoId(id)) return notFound();
  const video = await getVideo(id);
  if (!video) return notFound();
  await deleteVideo(video);
  return json({ id, deleted: true });
}

export async function removeComment(id: string, commentId: string): Promise<Response> {
  if (!isVideoId(id) || !/^[0-9A-Za-z]{8,32}$/.test(commentId)) return notFound();
  return (await deleteComment(id, commentId)) ? json({ id: commentId, deleted: true }) : fail(404, "not_found", "No such comment.");
}

/**
 * HTML to put a video on another site. `full` adds the transcript and structured data to the
 * host page, so that page gets the search credit. Refused while the link is closed or gated.
 */
export async function getEmbedCode(req: Request, id: string): Promise<Response> {
  if (!isVideoId(id)) return notFound();
  const video = await getVideo(id);
  if (!video || video.status !== "ready") return notFound();
  if (!isEmbeddable(video)) {
    return fail(409, "not_embeddable", "Turn the link on and remove its password and email gate to embed it.");
  }
  const base = baseUrl(req);
  const brand = await getBrand();
  // Public tags go into the search data only when the video itself is public.
  const keywords = isPublic(video) ? (await publicTagsFor(id)).map((t) => t.name) : [];
  const code = embedCode(video, base, brand.name || env().ownerName || null, keywords);
  return json({ embedUrl: embedUrl(base, id), public: isPublic(video), ...code });
}
