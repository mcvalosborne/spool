import { addComment, commentSchema, listComments } from "@/lib/comments";
import { configuredBaseUrl, crossOrigin, fail, ipHash, json, readJson, route, sameOrigin } from "@/lib/http";
import { noticeLater } from "@/lib/notify";
import { COMMENT_LIMIT, isLimited, recordHit } from "@/lib/ratelimit";
import { requireViewer } from "@/lib/viewer-route";

export const dynamic = "force-dynamic";

export const GET = route<{ id: string }>(async (req, { id }) => {
  const access = await requireViewer(req, id);
  if (access instanceof Response) return access;
  const allowed = access.video.allowComments;
  return json({ allowComments: allowed, comments: allowed ? await listComments(access.video.id) : [] });
});

export const POST = route<{ id: string }>(async (req, { id }) => {
  if (!sameOrigin(req)) return crossOrigin();
  const access = await requireViewer(req, id);
  if (access instanceof Response) return access;
  if (!access.video.allowComments) return fail(403, "comments_disabled", "Comments are turned off for this video.");

  const body = await readJson(req, commentSchema);
  if (!body.ok) return body.response;

  const hash = ipHash(req);
  const key = `${access.video.id}:${hash}`;
  if (await isLimited(COMMENT_LIMIT, key)) {
    return fail(429, "too_many_comments", "You are commenting too fast. Try again in a few minutes.", {
      "Retry-After": String(COMMENT_LIMIT.windowSec),
    });
  }
  await recordHit(COMMENT_LIMIT, key);
  const comment = await addComment(access.video.id, access.video.durationSec, body.data, hash);
  if (comment.kind === "comment" && !access.isOwner) {
    noticeLater(
      access.video,
      "comment",
      comment.id,
      { name: comment.name, body: comment.body, atSec: comment.atSec, email: access.email },
      configuredBaseUrl(),
    );
  }
  return json({ comment }, 201);
});
