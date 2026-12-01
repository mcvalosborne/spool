export interface UploadTarget {
  url: string;
  method: "PUT";
  headers: Record<string, string>;
}

export interface DownloadOptions {
  expiresSec: number;
  contentType?: string;
  /** When set, the browser saves the file under this name instead of playing it. */
  downloadName?: string;
}

/**
 * The whole storage surface the app needs. Two drivers implement it:
 * local (files on disk, served by this app) and s3 (presigned URLs).
 */
export interface StorageDriver {
  readonly kind: "local" | "s3";
  /** Presigned PUT. null means "upload to this app's own route" (local driver). */
  presignUpload(key: string, contentType: string): Promise<UploadTarget | null>;
  /** Presigned GET. null means "stream through this app's own route" (local driver). */
  presignDownload(key: string, options: DownloadOptions): Promise<string | null>;
  /** Size in bytes, or null when the object does not exist. */
  size(key: string): Promise<number | null>;
  remove(keys: string[]): Promise<void>;
}

const EXTENSIONS: Record<string, string> = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

export const VIDEO_CONTENT_TYPES = Object.keys(EXTENSIONS) as [string, ...string[]];
export const POSTER_CONTENT_TYPE = "image/jpeg";

export const videoKey = (id: string, contentType: string) => `videos/${id}/video.${EXTENSIONS[contentType] ?? "mp4"}`;
export const posterKey = (id: string) => `videos/${id}/poster.jpg`;
export const fileExtension = (contentType: string) => EXTENSIONS[contentType] ?? "mp4";
