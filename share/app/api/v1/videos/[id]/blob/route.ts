import { env } from "@/lib/env";
import { route } from "@/lib/http";
import { receiveLocalUpload } from "@/lib/local-upload";
import { videoKey } from "@/lib/storage";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export const PUT = route<{ id: string }>((req, { id }) =>
  receiveLocalUpload(req, id, (video) => ({
    key: videoKey(video.id, video.contentType),
    maxBytes: env().maxUploadBytes,
    allowed: (type) => type === video.contentType || type === "application/octet-stream",
  })),
);
