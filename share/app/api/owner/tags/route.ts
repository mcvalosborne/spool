import { route } from "@/lib/http";
import { requireOwner } from "@/lib/owner-route";
import { getTags, postTag } from "@/lib/tag-handlers";

export const dynamic = "force-dynamic";

export const GET = route(async (req) => requireOwner(req) ?? getTags());
export const POST = route(async (req) => requireOwner(req) ?? postTag(req));
