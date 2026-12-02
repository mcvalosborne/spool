import { route } from "@/lib/http";
import { receiveLocalUpload, videoTarget } from "@/lib/local-upload";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export const PUT = route<{ id: string }>((req, { id }) => receiveLocalUpload(req, id, videoTarget));
