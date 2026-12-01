import { z } from "zod";
import { fail, json, readJson } from "./http";
import { isVideoId } from "./ids";
import {
  addSnippets,
  createTag,
  deleteSnippet,
  deleteTag,
  isSnippetId,
  isTagId,
  listSnippets,
  listTags,
  snippetInputSchema,
  snippetPatchSchema,
  TagError,
  tagInputSchema,
  tagPatchSchema,
  updateSnippet,
  updateTag,
} from "./tags";
import { getVideo } from "./videos";

/** Shared tag handlers. Auth happens in the route. */

async function guard(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof TagError) return fail(400, "invalid_input", e.message);
    throw e;
  }
}

export const getTags = async () => json({ tags: await listTags() });

export const postTag = (req: Request) =>
  guard(async () => {
    const body = await readJson(req, tagInputSchema);
    if (!body.ok) return body.response;
    return json(await createTag(body.data), 201);
  });

export const patchTag = (req: Request, id: string) =>
  guard(async () => {
    if (!isTagId(id)) return fail(404, "not_found", "No such tag.");
    const body = await readJson(req, tagPatchSchema);
    if (!body.ok) return body.response;
    const tag = await updateTag(id, body.data);
    return tag ? json(tag) : fail(404, "not_found", "No such tag.");
  });

export const removeTag = async (id: string) =>
  isTagId(id) && (await deleteTag(id)) ? json({ id, deleted: true }) : fail(404, "not_found", "No such tag.");

export async function getVideoSnippets(id: string) {
  if (!isVideoId(id)) return fail(404, "not_found", "No such video.");
  return json({ snippets: await listSnippets({ videoId: id }) });
}

const addSchema = z.strictObject({ snippets: z.array(snippetInputSchema).min(1).max(200) });

export const postVideoSnippets = (req: Request, id: string) =>
  guard(async () => {
    if (!isVideoId(id)) return fail(404, "not_found", "No such video.");
    const video = await getVideo(id);
    if (!video) return fail(404, "not_found", "No such video.");
    const body = await readJson(req, addSchema, 256 * 1024);
    if (!body.ok) return body.response;
    return json({ snippets: await addSnippets(video, body.data.snippets) }, 201);
  });

export const patchSnippet = (req: Request, id: string) =>
  guard(async () => {
    if (!isSnippetId(id)) return fail(404, "not_found", "No such moment.");
    const body = await readJson(req, snippetPatchSchema);
    if (!body.ok) return body.response;
    const s = await updateSnippet(id, body.data);
    return s ? json(s) : fail(404, "not_found", "No such moment.");
  });

export const removeSnippet = async (id: string) =>
  isSnippetId(id) && (await deleteSnippet(id)) ? json({ id, deleted: true }) : fail(404, "not_found", "No such moment.");
