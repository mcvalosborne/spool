import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { POST as approveRoute } from "@/app/api/owner/connect/route";
import { DELETE as disconnectRoute } from "@/app/api/owner/devices/[id]/route";
import { GET as healthRoute } from "@/app/api/v1/health/route";
import { POST as tokenRoute } from "@/app/api/v1/connect/token/route";
import { safeNextPath } from "@/lib/connect";
import { listDevices } from "@/lib/devices";
import { ownerCookie } from "@/lib/session";
import { ctx, req } from "./helpers";

const owner = () => ownerCookie().split(";")[0]!;

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

async function approve(challenge: string, name = "Test MacBook") {
  const state = randomBytes(16).toString("base64url");
  const res = await approveRoute(
    req("POST", "/api/owner/connect", { cookie: owner(), json: { challenge, state, name } }),
    ctx({}),
  );
  expect(res.status).toBe(200);
  const url = new URL(((await res.json()) as { url: string }).url);
  expect(url.protocol).toBe("spool:");
  expect(url.searchParams.get("state")).toBe(state);
  return url.searchParams.get("code")!;
}

const redeem = (code: string, verifier: string, ip = "198.51.100.7") =>
  tokenRoute(req("POST", "/api/v1/connect/token", { json: { code, verifier }, origin: false, ip }), ctx({}));

describe("connect a Mac", () => {
  it("needs the owner to approve", async () => {
    const { challenge } = pkce();
    const json = { challenge, state: "s".repeat(20), name: "x" };
    const anon = await approveRoute(req("POST", "/api/owner/connect", { json }), ctx({}));
    expect(anon.status).toBe(401);
    const cross = await approveRoute(
      req("POST", "/api/owner/connect", { json, cookie: owner(), origin: "https://evil.test" }),
      ctx({}),
    );
    expect(cross.status).toBe(403);
  });

  it("swaps the code for a token that works, once", async () => {
    const { verifier, challenge } = pkce();
    const code = await approve(challenge);
    const res = await redeem(code, verifier);
    expect(res.status).toBe(200);
    const { token, device } = (await res.json()) as { token: string; device: { id: string; name: string } };
    expect(device.name).toBe("Test MacBook");

    const health = await healthRoute(req("GET", "/api/v1/health", { bearer: token }), ctx({}));
    expect(health.status).toBe(200);

    expect((await redeem(code, verifier)).status).toBe(400);

    const off = await disconnectRoute(
      req("DELETE", `/api/owner/devices/${device.id}`, { cookie: owner() }),
      ctx({ id: device.id }),
    );
    expect(off.status).toBe(200);
    const after = await healthRoute(req("GET", "/api/v1/health", { bearer: token }), ctx({}));
    expect(after.status).toBe(401);
  });

  it("refuses the wrong verifier and burns the code", async () => {
    const { verifier, challenge } = pkce();
    const code = await approve(challenge);
    expect((await redeem(code, pkce().verifier, "198.51.100.8")).status).toBe(400);
    expect((await redeem(code, verifier, "198.51.100.8")).status).toBe(400);
    const names = (await listDevices()).map((d) => d.name);
    expect(names.every((n) => n === "Test MacBook")).toBe(true);
  });

  it("only follows same-site next paths after sign-in", () => {
    expect(safeNextPath("/connect?a=1")).toBe("/connect?a=1");
    expect(safeNextPath("//evil.test")).toBeNull();
    expect(safeNextPath("https://evil.test")).toBeNull();
    expect(safeNextPath("/\\evil.test")).toBeNull();
  });
});

describe("folders", () => {
  it("stores the Mac library folder on create and patch", async () => {
    const { POST: createRoute } = await import("@/app/api/v1/videos/route");
    const { PATCH: patchRoute } = await import("@/app/api/v1/videos/[id]/route");
    const { TOKEN } = await import("./helpers");
    const body = {
      title: "Folder test",
      durationSec: 3,
      width: 1280,
      height: 720,
      sizeBytes: 1000,
      contentType: "video/mp4",
      hasPoster: false,
      folder: "  Client\ndemos  ",
    };
    const res = await createRoute(req("POST", "/api/v1/videos", { json: body, bearer: TOKEN(), origin: false }), ctx({}));
    expect(res.status).toBe(201);
    const created = (await res.json()) as { id: string };
    const { GET: detailRoute } = await import("@/app/api/v1/videos/[id]/route");
    const detail = await detailRoute(req("GET", `/api/v1/videos/${created.id}`, { bearer: TOKEN() }), ctx({ id: created.id }));
    expect(((await detail.json()) as { folder: string | null }).folder).toBe("Client demos");
    const moved = await patchRoute(
      req("PATCH", `/api/v1/videos/${created.id}`, { json: { folder: "" }, bearer: TOKEN(), origin: false }),
      ctx({ id: created.id }),
    );
    expect(((await moved.json()) as { folder: string | null }).folder).toBeNull();
  });
});
