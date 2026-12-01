import fsp from "node:fs/promises";
import { parseRange } from "./range";
import { fileRangeStream, localPath } from "./storage/local";

export interface ServeOptions {
  contentType: string;
  downloadName?: string;
  cacheControl?: string;
}

/** Serve a local blob with single-range support (what Safari needs to seek). */
export async function serveLocalFile(req: Request, key: string, options: ServeOptions): Promise<Response> {
  const filePath = localPath(key);
  let size: number;
  try {
    const stat = await fsp.stat(filePath);
    if (!stat.isFile()) throw new Error("not a file");
    size = stat.size;
  } catch {
    return new Response(JSON.stringify({ error: "not_available" }), {
      status: 404,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  const headers = new Headers({
    "Content-Type": options.contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": options.cacheControl ?? "private, no-store",
  });
  if (options.downloadName) {
    const safe = options.downloadName.replace(/[^\w.\- ]+/g, "_");
    headers.set("Content-Disposition", `attachment; filename="${safe}"`);
  }

  const range = parseRange(req.headers.get("range"), size);
  if (range === "unsatisfiable") {
    headers.set("Content-Range", `bytes */${size}`);
    headers.delete("Content-Type");
    return new Response(null, { status: 416, headers });
  }
  const head = req.method === "HEAD";
  if (range) {
    headers.set("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
    headers.set("Content-Length", String(range.end - range.start + 1));
    return new Response(head ? null : fileRangeStream(filePath, range.start, range.end), { status: 206, headers });
  }
  headers.set("Content-Length", String(size));
  return new Response(head || size === 0 ? null : fileRangeStream(filePath, 0, size - 1), { status: 200, headers });
}

/** JPEG unless the first bytes say PNG. */
export async function sniffImageType(key: string): Promise<string> {
  try {
    const handle = await fsp.open(localPath(key), "r");
    try {
      const { buffer } = await handle.read(Buffer.alloc(4), 0, 4, 0);
      return buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 ? "image/png" : "image/jpeg";
    } finally {
      await handle.close();
    }
  } catch {
    return "image/jpeg";
  }
}
