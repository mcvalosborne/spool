import { route } from "@/lib/http";
import { videoTarget, receiveLocalUpload } from "@/lib/local-upload";
import { requireOwner } from "@/lib/owner-route";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Local storage only: the browser recorder's video file. */
export const PUT = route<{ id: string }>((req, { id }) => receiveLocalUpload(req, id, videoTarget, requireOwner));
