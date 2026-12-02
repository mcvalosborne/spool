import { route } from "@/lib/http";
import { posterTarget, receiveLocalUpload } from "@/lib/local-upload";
import { requireOwner } from "@/lib/owner-route";

export const dynamic = "force-dynamic";

/** Local storage only: the browser recorder's poster frame. */
export const PUT = route<{ id: string }>((req, { id }) => receiveLocalUpload(req, id, posterTarget, requireOwner));
