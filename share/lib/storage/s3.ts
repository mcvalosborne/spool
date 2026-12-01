import { DeleteObjectsCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { StorageDriver } from "./types";

export interface S3Config {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

export function s3ConfigFromEnv(source: NodeJS.ProcessEnv = process.env): S3Config {
  const need = (name: string) => {
    const value = (source[name] ?? "").trim();
    if (!value) throw new Error(`STORAGE_DRIVER=s3 needs ${name}.`);
    return value;
  };
  return {
    endpoint: need("S3_ENDPOINT"),
    region: (source.S3_REGION ?? "").trim() || "auto",
    bucket: need("S3_BUCKET"),
    accessKeyId: need("S3_ACCESS_KEY_ID"),
    secretAccessKey: need("S3_SECRET_ACCESS_KEY"),
    // Supabase Storage needs path-style; R2 accepts it too, so it is the default.
    forcePathStyle: (source.S3_FORCE_PATH_STYLE ?? "true").toLowerCase() !== "false",
  };
}

const UPLOAD_URL_TTL_SEC = 60 * 60;

export function createS3Storage(config: S3Config = s3ConfigFromEnv()): StorageDriver {
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    // Newer SDKs add CRC32 checksum params to presigned URLs by default.
    // R2 and Supabase Storage reject or ignore them, so only send when required.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  const Bucket = config.bucket;

  return {
    kind: "s3",
    async presignUpload(key, contentType) {
      const url = await getSignedUrl(client, new PutObjectCommand({ Bucket, Key: key, ContentType: contentType }), {
        expiresIn: UPLOAD_URL_TTL_SEC,
      });
      return { url, method: "PUT", headers: { "Content-Type": contentType } };
    },
    async presignDownload(key, options) {
      const command = new GetObjectCommand({
        Bucket,
        Key: key,
        ResponseContentType: options.contentType,
        ResponseContentDisposition: options.downloadName
          ? `attachment; filename="${options.downloadName.replace(/[^\w.\- ]+/g, "_")}"`
          : undefined,
      });
      return getSignedUrl(client, command, { expiresIn: options.expiresSec });
    },
    async size(key) {
      try {
        const head = await client.send(new HeadObjectCommand({ Bucket, Key: key }));
        return typeof head.ContentLength === "number" ? head.ContentLength : null;
      } catch (err) {
        const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
        if (status === 404 || (err as Error).name === "NotFound") return null;
        throw err;
      }
    },
    async remove(keys) {
      if (keys.length === 0) return;
      await client.send(
        new DeleteObjectsCommand({ Bucket, Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true } }),
      );
    },
  };
}
