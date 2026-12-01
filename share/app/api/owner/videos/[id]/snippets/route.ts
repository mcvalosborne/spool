import { route } from "@/lib/http";
import { requireOwner } from "@/lib/owner-route";
import { getVideoSnippets, postVideoSnippets } from "@/lib/tag-handlers";

export const dynamic = "force-dynamic";

export const GET = route<{ id: string }>(async (req, { id }) => requireOwner(req) ?? getVideoSnippets(id));
export const POST = route<{ id: string }>(async (req, { id }) => requireOwner(req) ?? postVideoSnippets(req, id));
