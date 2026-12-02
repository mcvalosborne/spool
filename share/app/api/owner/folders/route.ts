import { z } from "zod";
import { createFolder, deleteFolder, folderName, listFolders, renameFolder } from "@/lib/folders";
import { json, readJson, route } from "@/lib/http";
import { requireOwner } from "@/lib/owner-route";

export const dynamic = "force-dynamic";

export const GET = route(async (req) => requireOwner(req) ?? json({ folders: await listFolders() }));

export const POST = route(async (req) => {
  const denied = requireOwner(req);
  if (denied) return denied;
  const body = await readJson(req, z.strictObject({ name: folderName }));
  if (!body.ok) return body.response;
  await createFolder(body.data.name);
  return json({ folders: await listFolders() }, 201);
});

export const PATCH = route(async (req) => {
  const denied = requireOwner(req);
  if (denied) return denied;
  const body = await readJson(req, z.strictObject({ from: folderName, to: folderName }));
  if (!body.ok) return body.response;
  const moved = await renameFolder(body.data.from, body.data.to);
  return json({ moved, folders: await listFolders() });
});

export const DELETE = route(async (req) => {
  const denied = requireOwner(req);
  if (denied) return denied;
  const body = await readJson(req, z.strictObject({ name: folderName }));
  if (!body.ok) return body.response;
  const moved = await deleteFolder(body.data.name);
  return json({ moved, folders: await listFolders() });
});
