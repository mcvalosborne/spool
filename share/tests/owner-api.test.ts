import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GET as healthRoute } from "@/app/api/v1/health/route";
import { GET as listRoute, POST as createRoute } from "@/app/api/v1/videos/route";
import { DELETE as deleteRoute, GET as detailRoute, PATCH as patchRoute } from "@/app/api/v1/videos/[id]/route";
import { PUT as blobRoute } from "@/app/api/v1/videos/[id]/blob/route";
import { PUT as posterPutRoute } from "@/app/api/v1/videos/[id]/poster/route";
import { POST as completeRoute } from "@/app/api/v1/videos/[id]/complete/route";
import { GET as sourceRoute } from "@/app/api/v/[id]/source/route";
import { GET as streamRoute } from "@/app/api/v/[id]/stream/route";
import { GET as posterRoute } from "@/app/api/v/[id]/poster/route";
import { GET as downloadRoute } from "@/app/api/v/[id]/download/route";
import { resolveViewer } from "@/lib/access";
import { BASE, ctx, fakeMp4, readyVideo, req, TOKEN } from "./helpers";

const valid = {
  title: "Quarterly walkthrough",
  durationSec: 6,
  width: 1280,
  height: 720,
  sizeBytes: 5000,
  contentType: "video/mp4",
  hasPoster: true,
};

describe("bearer auth", () => {
  const calls: Array<[string, () => Promise<Response>]> = [
    ["health", () => healthRoute(req("GET", "/api/v1/health"), ctx({}))],
    ["list", () => listRoute(req("GET", "/api/v1/videos"), ctx({}))],
    ["create", () => createRoute(req("POST", "/api/v1/videos", { json: valid }), ctx({}))],
    ["detail", () => detailRoute(req("GET", `/api/v1/videos/${"a".repeat(22)}`), ctx({ id: "a".repeat(22) }))],
    ["patch", () => patchRoute(req("PATCH", `/api/v1/videos/${"a".repeat(22)}`, { json: { title: "x" } }), ctx({ id: "a".repeat(22) }))],
    ["delete", () => deleteRoute(req("DELETE", `/api/v1/videos/${"a".repeat(22)}`), ctx({ id: "a".repeat(22) }))],
    ["complete", () => completeRoute(req("POST", `/api/v1/videos/${"a".repeat(22)}/complete`), ctx({ id: "a".repeat(22) }))],
    ["blob", () => blobRoute(req("PUT", `/api/v1/videos/${"a".repeat(22)}/blob`, { body: "x" }), ctx({ id: "a".repeat(22) }))],
  ];

  it.each(calls)("%s rejects a missing token", async (_name, call) => {
    const res = await call();
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: "unauthorized" });
  });

  it("rejects wrong, truncated and non-bearer tokens", async () => {
    for (const authorization of [`Bearer ${TOKEN()}x`, `Bearer ${TOKEN().slice(0, -1)}`, `Basic ${TOKEN()}`, TOKEN(), "Bearer "]) {
      const res = await healthRoute(req("GET", "/api/v1/health", { headers: { authorization } }), ctx({}));
      expect(res.status).toBe(401);
    }
  });

  it("accepts the right token", async () => {
    const res = await healthRoute(req("GET", "/api/v1/health", { bearer: TOKEN() }), ctx({}));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, version: expect.stringMatching(/^\d+\.\d+\.\d+/) });
  });
});

describe("create → upload → complete → view", () => {
  it("runs the whole flow with the documented shapes", async () => {
    const video = fakeMp4(5000);
    const poster = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

    const created = await createRoute(req("POST", "/api/v1/videos", { bearer: TOKEN(), json: valid }), ctx({}));
    expect(created.status).toBe(201);
    const body = await created.json();
    const id: string = body.id;
    expect(id).toMatch(/^[0-9A-Za-z]{22}$/);
    expect(body).toEqual({
      id,
      shareUrl: `${BASE}/v/${id}`,
      upload: { url: `${BASE}/api/v1/videos/${id}/blob`, method: "PUT", headers: { "Content-Type": "video/mp4" } },
      posterUpload: { url: `${BASE}/api/v1/videos/${id}/poster`, method: "PUT", headers: { "Content-Type": "image/jpeg" } },
    });
    expect(JSON.stringify(body)).not.toContain(TOKEN());

    // not viewable before the upload is completed
    expect((await resolveViewer(id, null)).state).toBe("unavailable");
    expect((await sourceRoute(req("GET", `/api/v/${id}/source`), ctx({ id }))).status).toBe(404);

    // completing without a blob is refused
    const early = await completeRoute(req("POST", `/api/v1/videos/${id}/complete`, { bearer: TOKEN() }), ctx({ id }));
    expect(early.status).toBe(409);
    expect(await early.json()).toMatchObject({ error: "upload_missing" });

    const put = await blobRoute(
      req("PUT", `/api/v1/videos/${id}/blob`, { bearer: TOKEN(), body: video, headers: { "content-type": "video/mp4" } }),
      ctx({ id }),
    );
    expect(put.status).toBe(200);
    expect(await put.json()).toEqual({ ok: true, bytes: 5000 });

    const putPoster = await posterPutRoute(
      req("PUT", `/api/v1/videos/${id}/poster`, { bearer: TOKEN(), body: poster, headers: { "content-type": "image/jpeg" } }),
      ctx({ id }),
    );
    expect(putPoster.status).toBe(200);

    const done = await completeRoute(req("POST", `/api/v1/videos/${id}/complete`, { bearer: TOKEN() }), ctx({ id }));
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ id, shareUrl: `${BASE}/v/${id}`, status: "ready" });

    // blob landed under the data dir, no temp files left behind
    const dir = path.join(process.env.SPOOL_DATA_DIR!, "blobs", "videos", id);
    expect(fs.readdirSync(dir).sort()).toEqual(["poster.jpg", "video.mp4"]);

    // viewer can now resolve it and play it
    const access = await resolveViewer(id, null);
    expect(access.state).toBe("ok");
    const source = await sourceRoute(req("GET", `/api/v/${id}/source`), ctx({ id }));
    expect(source.status).toBe(200);
    expect(await source.json()).toEqual({ url: `/api/v/${id}/stream`, expiresInSec: null });

    const full = await streamRoute(req("GET", `/api/v/${id}/stream`), ctx({ id }));
    expect(full.status).toBe(200);
    expect(full.headers.get("content-type")).toBe("video/mp4");
    expect(full.headers.get("accept-ranges")).toBe("bytes");
    expect(full.headers.get("content-length")).toBe("5000");
    expect(new Uint8Array(await full.arrayBuffer())).toEqual(video);

    const posterRes = await posterRoute(req("GET", `/api/v/${id}/poster`), ctx({ id }));
    expect(posterRes.status).toBe(200);
    expect(posterRes.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await posterRes.arrayBuffer())).toEqual(poster);

    // owner detail + list
    const detail = await detailRoute(req("GET", `/api/v1/videos/${id}`, { bearer: TOKEN() }), ctx({ id }));
    expect(detail.status).toBe(200);
    const d = await detail.json();
    expect(d).toMatchObject({
      id,
      shareUrl: `${BASE}/v/${id}`,
      title: "Quarterly walkthrough",
      status: "ready",
      linkStatus: "active",
      durationSec: 6,
      sizeBytes: 5000,
      hasPoster: true,
      hasPassword: false,
      requireEmail: false,
      allowComments: true,
      allowDownload: false,
      revoked: false,
      expiresAt: null,
      stats: { views: 0, uniqueViewers: 0, avgPercentWatched: 0, completionRate: 0, comments: 0 },
      retention: { bucketSec: 1, buckets: [0, 0, 0, 0, 0, 0], sessions: 0 },
      viewers: [],
      comments: [],
    });
    expect(d).not.toHaveProperty("passwordHash");

    const list = await listRoute(req("GET", "/api/v1/videos", { bearer: TOKEN() }), ctx({}));
    const l = await list.json();
    expect(l.videos.map((v: { id: string }) => v.id)).toContain(id);

    // re-upload after completion is refused
    const again = await blobRoute(
      req("PUT", `/api/v1/videos/${id}/blob`, { bearer: TOKEN(), body: video, headers: { "content-type": "video/mp4" } }),
      ctx({ id }),
    );
    expect(again.status).toBe(409);

    // delete removes the rows and the files
    const del = await deleteRoute(req("DELETE", `/api/v1/videos/${id}`, { bearer: TOKEN() }), ctx({ id }));
    expect(del.status).toBe(200);
    expect(fs.existsSync(dir)).toBe(false);
    expect((await detailRoute(req("GET", `/api/v1/videos/${id}`, { bearer: TOKEN() }), ctx({ id }))).status).toBe(404);
    expect((await streamRoute(req("GET", `/api/v/${id}/stream`), ctx({ id }))).status).toBe(404);
  });

  it("records the real uploaded size, not the declared one", async () => {
    const v = await readyVideo({ bytes: 777 });
    const detail = await detailRoute(req("GET", `/api/v1/videos/${v.id}`, { bearer: TOKEN() }), ctx({ id: v.id }));
    expect((await detail.json()).sizeBytes).toBe(777);
  });

  it("lists newest first", async () => {
    const a = await readyVideo({ title: "older" });
    await new Promise((r) => setTimeout(r, 15));
    const b = await readyVideo({ title: "newer" });
    const list = await (await listRoute(req("GET", "/api/v1/videos", { bearer: TOKEN() }), ctx({}))).json();
    const ids = list.videos.map((v: { id: string }) => v.id) as string[];
    expect(ids.indexOf(b.id)).toBeLessThan(ids.indexOf(a.id));
  });

  it("validates create input", async () => {
    const bad: unknown[] = [
      { ...valid, title: "" },
      { ...valid, title: "x".repeat(201) },
      { ...valid, durationSec: 0 },
      { ...valid, durationSec: "6" },
      { ...valid, width: 12.5 },
      { ...valid, sizeBytes: -1 },
      { ...valid, contentType: "text/html" },
      { ...valid, hasPoster: "yes" },
      { ...valid, extra: true },
      { title: "only a title" },
      [],
      "nope",
    ];
    for (const json of bad) {
      const res = await createRoute(req("POST", "/api/v1/videos", { bearer: TOKEN(), json }), ctx({}));
      expect(res.status, JSON.stringify(json)).toBe(400);
    }
    const notJson = await createRoute(req("POST", "/api/v1/videos", { bearer: TOKEN(), body: "{nope" }), ctx({}));
    expect(notJson.status).toBe(400);
    const huge = await createRoute(req("POST", "/api/v1/videos", { bearer: TOKEN(), json: { ...valid, sizeBytes: 2 ** 40 } }), ctx({}));
    expect(huge.status).toBe(413);
  });

  it("rejects ids that are not ids before touching storage", async () => {
    for (const id of ["..", "x", "a".repeat(22) + "/..", "%2e%2e"]) {
      const res = await blobRoute(req("PUT", "/api/v1/videos/x/blob", { bearer: TOKEN(), body: "x" }), ctx({ id }));
      expect(res.status).toBe(404);
    }
  });
});

describe("PATCH link settings", () => {
  it("updates each field and reports it back", async () => {
    const v = await readyVideo();
    const patch = async (json: unknown) =>
      patchRoute(req("PATCH", `/api/v1/videos/${v.id}`, { bearer: TOKEN(), json }), ctx({ id: v.id }));

    let res = await patch({ title: "Renamed", requireEmail: true, allowComments: false, allowDownload: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ title: "Renamed", requireEmail: true, allowComments: false, allowDownload: true });

    res = await patch({ password: "hunter2hunter2" });
    expect(await res.json()).toMatchObject({ hasPassword: true });
    res = await patch({ password: null });
    expect(await res.json()).toMatchObject({ hasPassword: false });

    res = await patch({ expiresAt: "2099-01-01T00:00:00Z" });
    expect(await res.json()).toMatchObject({ expiresAt: "2099-01-01T00:00:00.000Z", linkStatus: "active" });
    res = await patch({ expiresAt: "2001-01-01T00:00:00+02:00" });
    expect(await res.json()).toMatchObject({ linkStatus: "expired" });
    res = await patch({ expiresAt: null, revoked: true });
    expect(await res.json()).toMatchObject({ expiresAt: null, revoked: true, linkStatus: "revoked" });
  });

  it("rejects bad patches", async () => {
    const v = await readyVideo();
    for (const json of [{}, { title: "" }, { password: "" }, { expiresAt: "tomorrow" }, { revoked: "yes" }, { unknownField: 1 }, { id: "x" }]) {
      const res = await patchRoute(req("PATCH", `/api/v1/videos/${v.id}`, { bearer: TOKEN(), json }), ctx({ id: v.id }));
      expect(res.status, JSON.stringify(json)).toBe(400);
    }
    const missing = await patchRoute(
      req("PATCH", `/api/v1/videos/${"z".repeat(22)}`, { bearer: TOKEN(), json: { title: "x" } }),
      ctx({ id: "z".repeat(22) }),
    );
    expect(missing.status).toBe(404);
  });
});

describe("Range requests on the local stream route", () => {
  it("answers 206 with the right Content-Range and bytes", async () => {
    const v = await readyVideo({ bytes: 1000 });
    const get = (range: string) => streamRoute(req("GET", `/api/v/${v.id}/stream`, { headers: { range } }), ctx({ id: v.id }));

    let res = await get("bytes=0-99");
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 0-99/1000");
    expect(res.headers.get("content-length")).toBe("100");
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(v.bytes.slice(0, 100));

    res = await get("bytes=0-1"); // Safari's probe
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 0-1/1000");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(v.bytes.slice(0, 2));

    res = await get("bytes=950-");
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 950-999/1000");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(v.bytes.slice(950));

    res = await get("bytes=990-5000");
    expect(res.headers.get("content-range")).toBe("bytes 990-999/1000");
    expect(res.headers.get("content-length")).toBe("10");
  });

  it("supports suffix ranges", async () => {
    const v = await readyVideo({ bytes: 1000 });
    const res = await streamRoute(req("GET", `/api/v/${v.id}/stream`, { headers: { range: "bytes=-100" } }), ctx({ id: v.id }));
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 900-999/1000");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(v.bytes.slice(900));
  });

  it("answers 416 past the end", async () => {
    const v = await readyVideo({ bytes: 1000 });
    for (const range of ["bytes=1000-", "bytes=2000-3000", "bytes=-0"]) {
      const res = await streamRoute(req("GET", `/api/v/${v.id}/stream`, { headers: { range } }), ctx({ id: v.id }));
      expect(res.status, range).toBe(416);
      expect(res.headers.get("content-range")).toBe("bytes */1000");
    }
  });

  it("streams files larger than one chunk intact", async () => {
    const v = await readyVideo({ bytes: 700_000 });
    const res = await streamRoute(req("GET", `/api/v/${v.id}/stream`, { headers: { range: "bytes=100-650099" } }), ctx({ id: v.id }));
    expect(res.status).toBe(206);
    const got = new Uint8Array(await res.arrayBuffer());
    expect(got.byteLength).toBe(650_000);
    expect(Buffer.compare(got, v.bytes.slice(100, 650_100))).toBe(0);
  });
});

describe("download", () => {
  it("is off by default and on when allowed", async () => {
    const v = await readyVideo({ title: "My demo: v2!" });
    expect((await downloadRoute(req("GET", `/api/v/${v.id}/download`), ctx({ id: v.id }))).status).toBe(403);
    await patchRoute(req("PATCH", `/api/v1/videos/${v.id}`, { bearer: TOKEN(), json: { allowDownload: true } }), ctx({ id: v.id }));
    const res = await downloadRoute(req("GET", `/api/v/${v.id}/download`), ctx({ id: v.id }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="My-demo-v2.mp4"');
  });
});
