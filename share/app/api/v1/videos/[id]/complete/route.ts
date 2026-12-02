import { requireBearer, route } from "@/lib/http";
import { finishUpload } from "@/lib/uploads";

export const dynamic = "force-dynamic";

export const POST = route<{ id: string }>(async (req, { id }) => (await requireBearer(req)) ?? finishUpload(req, id));
