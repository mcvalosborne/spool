import { describe, expect, it } from "vitest";
import { createS3Storage, s3ConfigFromEnv } from "@/lib/storage/s3";

// No bucket is reachable from tests. Presigning is pure local signing, so the URL shape can still be checked.
const base = { region: "auto", bucket: "spool", accessKeyId: "AKIDEXAMPLE", secretAccessKey: "secret-secret-secret" };

describe("s3 driver presigning", () => {
  it("makes a path-style presigned PUT without checksum parameters (Supabase Storage)", async () => {
    const s3 = createS3Storage({ ...base, endpoint: "https://abc.storage.supabase.co/storage/v1/s3", forcePathStyle: true });
    const up = await s3.presignUpload("videos/ID/video.mp4", "video/mp4");
    expect(up).toMatchObject({ method: "PUT", headers: { "Content-Type": "video/mp4" } });
    const url = new URL(up!.url);
    expect(url.origin).toBe("https://abc.storage.supabase.co");
    expect(url.pathname).toBe("/storage/v1/s3/spool/videos/ID/video.mp4");
    expect(url.searchParams.get("X-Amz-Algorithm")).toBe("AWS4-HMAC-SHA256");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("3600");
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
    expect(url.search).not.toMatch(/checksum/i);
    expect(url.search).not.toContain("secret-secret-secret");
  });

  it("makes a virtual-hosted presigned GET valid for two hours (R2)", async () => {
    const s3 = createS3Storage({ ...base, endpoint: "https://acct.r2.cloudflarestorage.com", forcePathStyle: false });
    const url = new URL((await s3.presignDownload("videos/ID/video.mp4", { expiresSec: 7200, contentType: "video/mp4" }))!);
    expect(url.host).toBe("spool.acct.r2.cloudflarestorage.com");
    expect(url.pathname).toBe("/videos/ID/video.mp4");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("7200");
    expect(url.searchParams.get("response-content-type")).toBe("video/mp4");
    expect(url.searchParams.get("response-content-disposition")).toBeNull();
  });

  it("adds an attachment disposition for downloads", async () => {
    const s3 = createS3Storage({ ...base, endpoint: "https://acct.r2.cloudflarestorage.com", forcePathStyle: true });
    const url = new URL((await s3.presignDownload("videos/ID/video.mp4", { expiresSec: 300, downloadName: 'my "demo".mp4' }))!);
    expect(url.searchParams.get("response-content-disposition")).toBe('attachment; filename="my _demo_.mp4"');
  });

  it("reads its config from the documented env vars", () => {
    const env = {
      S3_ENDPOINT: "https://x.example",
      S3_BUCKET: "b",
      S3_ACCESS_KEY_ID: "k",
      S3_SECRET_ACCESS_KEY: "s",
    } as unknown as NodeJS.ProcessEnv;
    expect(s3ConfigFromEnv(env)).toEqual({ endpoint: "https://x.example", region: "auto", bucket: "b", accessKeyId: "k", secretAccessKey: "s", forcePathStyle: true });
    expect(s3ConfigFromEnv({ ...env, S3_REGION: "eu-west-1", S3_FORCE_PATH_STYLE: "false" })).toMatchObject({ region: "eu-west-1", forcePathStyle: false });
    expect(() => s3ConfigFromEnv({ ...env, S3_BUCKET: "" })).toThrow(/S3_BUCKET/);
  });
});
