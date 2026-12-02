import { route } from "@/lib/http";
import { requireOwner } from "@/lib/owner-route";
import { finishUpload } from "@/lib/uploads";

export const dynamic = "force-dynamic";

export const POST = route<{ id: string }>(async (req, { id }) => requireOwner(req) ?? finishUpload(req, id));
