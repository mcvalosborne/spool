import { describe, expect, it } from "vitest";
import { DELETE as folderDelete, GET as folderGet, PATCH as folderPatch, POST as folderPost } from "@/app/api/owner/folders/route";
import { POST as ownerCreate } from "@/app/api/owner/videos/route";
import { PUT as ownerBlob } from "@/app/api/owner/videos/[id]/blob/route";
import { PUT as ownerPoster } from "@/app/api/owner/videos/[id]/poster/route";
import { POST as ownerComplete } from "@/app/api/owner/videos/[id]/complete/route";
import { PATCH as ownerPatch } from "@/app/api/owner/videos/[id]/route";
import { getVideo } from "@/lib/videos";
import { ownerCookie } from "@/lib/session";
import { ctx, fakeMp4, readyVideo, req } from "./helpers";

const owner = () => ownerCookie().split(";")[0]!;
const list = async (res: Response) => ((await res.json()) as { folders: string[] }).folders;

describe("dashboard folders", () => {
  it("needs the owner, from the same site", async () => {
    expect((await folderPost(req("POST", "/api/owner/folders", { json: { name: "X" } }), ctx({}))).status).toBe(401);
    const cross = req("POST", "/api/owner/folders", { cookie: owner(), origin: "https://evil.example", json: { name: "X" } });
    expect((await folderPost(cross, ctx({}))).status).toBe(403);
  });

  it("keeps an empty folder, lists video folders too, and refuses a blank name", async () => {
    const a = await readyVideo({ title: "Tagged by the Mac" });
    await ownerPatch(req("PATCH", `/api/owner/videos/${a.id}`, { cookie: owner(), json: { folder: "Mac folder" } }), ctx({ id: a.id }));

    const made = await folderPost(req("POST", "/api/owner/folders", { cookie: owner(), json: { name: "  Client\ndemos " } }), ctx({}));
    expect(made.status).toBe(201);
    expect(await list(made)).toEqual(expect.arrayContaining(["Client demos", "Mac folder"]));

    const blank = await folderPost(req("POST", "/api/owner/folders", { cookie: owner(), json: { name: "   " } }), ctx({}));
    expect(blank.status).toBe(400);

    const got = await folderGet(req("GET", "/api/owner/folders", { cookie: owner(), headers: { "sec-fetch-site": "same-origin" } }), ctx({}));
    expect(await list(got)).toContain("Client demos");
  });

  it("renames a folder and moves its videos, then deletes it and keeps the videos", async () => {
    const v = await readyVideo({ title: "In Q3" });
    await folderPost(req("POST", "/api/owner/folders", { cookie: owner(), json: { name: "Q3" } }), ctx({}));
    await ownerPatch(req("PATCH", `/api/owner/videos/${v.id}`, { cookie: owner(), json: { folder: "Q3" } }), ctx({ id: v.id }));

    const renamed = await folderPatch(req("PATCH", "/api/owner/folders", { cookie: owner(), json: { from: "Q3", to: "Q3 roadmap" } }), ctx({}));
    expect(renamed.status).toBe(200);
    const body = (await renamed.json()) as { moved: number; folders: string[] };
    expect(body.moved).toBe(1);
    expect(body.folders).toContain("Q3 roadmap");
    expect(body.folders).not.toContain("Q3");
    expect((await getVideo(v.id))?.folder).toBe("Q3 roadmap");

    const gone = await folderDelete(req("DELETE", "/api/owner/folders", { cookie: owner(), json: { name: "Q3 roadmap" } }), ctx({}));
    expect(gone.status).toBe(200);
    expect(await list(gone)).not.toContain("Q3 roadmap");
    const after = await getVideo(v.id);
    expect(after).not.toBeNull();
    expect(after?.folder).toBeNull();
  });
});

describe("browser recorder upload", () => {
  const start = (cookie?: string, origin?: string) =>
    ownerCreate(
      req("POST", "/api/owner/videos", {
        cookie,
        origin,
        json: {
          title: "From the browser",
          durationSec: 12.5,
          width: 1280,
          height: 720,
          sizeBytes: 2000,
          contentType: "video/webm",
          hasPoster: true,
          folder: "Recorded online",
        },
      }),
      ctx({}),
    );

  it("needs the owner cookie from the same site", async () => {
    expect((await start()).status).toBe(401);
    expect((await start(owner(), "https://evil.example")).status).toBe(403);
  });

  it("creates, uploads the file and poster, and opens the link", async () => {
    const created = await start(owner());
    expect(created.status).toBe(201);
    const { id, upload, posterUpload } = (await created.json()) as {
      id: string;
      upload: { url: string };
      posterUpload: { url: string } | null;
    };
    expect(upload.url).toContain(`/api/owner/videos/${id}/blob`);
    expect(posterUpload?.url).toContain(`/api/owner/videos/${id}/poster`);

    // No owner cookie, no upload.
    const anon = await ownerBlob(
      req("PUT", `/api/owner/videos/${id}/blob`, { body: fakeMp4(2000), headers: { "content-type": "video/webm" } }),
      ctx({ id }),
    );
    expect(anon.status).toBe(401);

    const early = await ownerComplete(req("POST", `/api/owner/videos/${id}/complete`, { cookie: owner() }), ctx({ id }));
    expect(early.status).toBe(409);

    const put = await ownerBlob(
      req("PUT", `/api/owner/videos/${id}/blob`, { cookie: owner(), body: fakeMp4(2000), headers: { "content-type": "video/webm" } }),
      ctx({ id }),
    );
    expect(put.status).toBe(200);
    const poster = await ownerPoster(
      req("PUT", `/api/owner/videos/${id}/poster`, { cookie: owner(), body: fakeMp4(300), headers: { "content-type": "image/jpeg" } }),
      ctx({ id }),
    );
    expect(poster.status).toBe(200);

    const done = await ownerComplete(req("POST", `/api/owner/videos/${id}/complete`, { cookie: owner() }), ctx({ id }));
    expect(done.status).toBe(200);
    const video = await getVideo(id);
    expect(video).toMatchObject({ status: "ready", folder: "Recorded online", contentType: "video/webm", hasPoster: true, sizeBytes: 2000 });
  });
});
