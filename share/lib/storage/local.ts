import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { dataDir } from "../env";
import type { StorageDriver } from "./types";

const SAFE_KEY = /^[A-Za-z0-9_\-./]+$/;

export function blobRoot(): string {
  return path.join(dataDir(), "blobs");
}

/** Map a storage key to a path under .data/blobs, refusing anything that could escape it. */
export function localPath(key: string): string {
  if (!SAFE_KEY.test(key) || key.includes("..") || key.startsWith("/")) {
    throw new Error("Invalid storage key");
  }
  const root = blobRoot();
  const full = path.resolve(root, key);
  if (!full.startsWith(root + path.sep)) throw new Error("Invalid storage key");
  return full;
}

export class UploadTooLargeError extends Error {}

/**
 * Stream a request body to disk without buffering it. Writes to a temp file and
 * renames at the end so a half-finished upload is never visible under the real key.
 */
export async function writeLocal(key: string, body: ReadableStream<Uint8Array>, maxBytes: number): Promise<number> {
  const target = localPath(key);
  await fsp.mkdir(path.dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.${Date.now()}.part`;
  const file = await fsp.open(temp, "w");
  let written = 0;
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      written += value.byteLength;
      if (written > maxBytes) throw new UploadTooLargeError("Upload exceeds the allowed size");
      await file.write(value);
    }
    await file.close();
    await fsp.rename(temp, target);
    return written;
  } catch (err) {
    await reader.cancel().catch(() => {});
    await file.close().catch(() => {});
    await fsp.rm(temp, { force: true });
    throw err;
  }
}

/** Pull-based stream of bytes [start, end] of a file. Closes the handle when the client goes away. */
export function fileRangeStream(filePath: string, start: number, end: number): ReadableStream<Uint8Array> {
  const CHUNK = 256 * 1024;
  let handle: fsp.FileHandle | null = null;
  let position = start;
  const close = async () => {
    const h = handle;
    handle = null;
    if (h) await h.close().catch(() => {});
  };
  return new ReadableStream<Uint8Array>(
    {
    async pull(controller) {
      try {
        handle ??= await fsp.open(filePath, "r");
        const remaining = end - position + 1;
        if (remaining <= 0) {
          await close();
          controller.close();
          return;
        }
        const buffer = new Uint8Array(Math.min(CHUNK, remaining));
        const { bytesRead } = await handle.read(buffer, 0, buffer.byteLength, position);
        if (bytesRead === 0) {
          await close();
          controller.close();
          return;
        }
        position += bytesRead;
        controller.enqueue(bytesRead === buffer.byteLength ? buffer : buffer.subarray(0, bytesRead));
      } catch (err) {
        await close();
        controller.error(err);
      }
    },
    async cancel() {
      await close();
    },
    },
    // Open and read only when the consumer asks, so an unread response never holds a file handle.
    { highWaterMark: 0 },
  );
}

export function createLocalStorage(): StorageDriver {
  return {
    kind: "local",
    async presignUpload() {
      return null;
    },
    async presignDownload() {
      return null;
    },
    async size(key) {
      try {
        const stat = await fsp.stat(localPath(key));
        return stat.isFile() ? stat.size : null;
      } catch {
        return null;
      }
    },
    async remove(keys) {
      for (const key of keys) {
        const file = localPath(key);
        await fsp.rm(file, { force: true });
        const dir = path.dirname(file);
        if (dir !== blobRoot() && fs.existsSync(dir)) {
          const left = await fsp.readdir(dir);
          if (left.every((name) => name.endsWith(".part"))) await fsp.rm(dir, { recursive: true, force: true });
        }
      }
    },
  };
}
