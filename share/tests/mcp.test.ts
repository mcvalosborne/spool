import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GET as asMetadata } from "@/app/.well-known/oauth-authorization-server/route";
import { GET as prMetadata } from "@/app/.well-known/oauth-protected-resource/[[...path]]/route";
import { POST as mcpRoute, GET as mcpGet } from "@/app/api/mcp/route";
import { POST as registerRoute } from "@/app/api/oauth/register/route";
import { POST as tokenRoute } from "@/app/api/oauth/token/route";
import { POST as approveRoute } from "@/app/api/owner/oauth/route";
import { POST as macApprove } from "@/app/api/owner/connect/route";
import { DELETE as disconnectRoute } from "@/app/api/owner/devices/[id]/route";
import { BRAND_DEFAULT, getBrand, saveBrand } from "@/lib/brand";
import { listDevices } from "@/lib/devices";
import { checkAuthorize, isAllowedRedirect, readClient } from "@/lib/oauth";
import { ownerCookie } from "@/lib/session";
import { BASE, ctx, readyVideo, req, TOKEN } from "./helpers";

const owner = () => ownerCookie().split(";")[0]!;
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  return {
    verifier,
    challenge: createHash("sha256").update(verifier).digest("base64url"),
  };
}

async function register(redirect_uris = [REDIRECT], client_name = "Claude") {
  const res = await registerRoute(
    req("POST", "/api/oauth/register", {
      json: { redirect_uris, client_name },
      origin: false,
    }),
    ctx({}),
  );
  return res;
}

async function clientId() {
  const res = await register();
  expect(res.status).toBe(201);
  return ((await res.json()) as { client_id: string }).client_id;
}

function authorizeParams(
  client_id: string,
  challenge: string,
  extra: Record<string, string> = {},
) {
  return {
    response_type: "code",
    client_id,
    redirect_uri: REDIRECT,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "xyz-state",
    ...extra,
  };
}

async function approve(params: Record<string, string>) {
  const res = await approveRoute(
    req("POST", "/api/owner/oauth", { cookie: owner(), json: params }),
    ctx({}),
  );
  expect(res.status).toBe(200);
  const url = new URL(((await res.json()) as { url: string }).url);
  return url;
}

function token(body: Record<string, string>, ip = "203.0.113.20") {
  return tokenRoute(
    req("POST", "/api/oauth/token", {
      origin: false,
      ip,
      body: new URLSearchParams(body).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded" },
    }),
    ctx({}),
  );
}

/** Register, approve and swap the code: the whole flow Claude runs. */
async function connectApp(): Promise<string> {
  const id = await clientId();
  const { verifier, challenge } = pkce();
  const back = await approve(authorizeParams(id, challenge));
  const res = await token({
    grant_type: "authorization_code",
    code: back.searchParams.get("code")!,
    code_verifier: verifier,
    redirect_uri: REDIRECT,
    client_id: id,
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { access_token: string }).access_token;
}

let rpcId = 0;
async function rpc(bearer: string, method: string, params?: unknown) {
  const res = await mcpRoute(
    req("POST", "/api/mcp", {
      bearer,
      origin: false,
      json: { jsonrpc: "2.0", id: ++rpcId, method, params },
    }),
  );
  return {
    status: res.status,
    body: (await res.json()) as {
      result?: Record<string, unknown>;
      error?: { code: number };
    },
  };
}

async function call(
  bearer: string,
  name: string,
  args: Record<string, unknown> = {},
) {
  const { body } = await rpc(bearer, "tools/call", { name, arguments: args });
  const result = body.result as {
    isError?: boolean;
    structuredContent?: Record<string, unknown>;
    content: { text: string }[];
  };
  return result;
}

describe("OAuth for AI apps", () => {
  it("publishes discovery metadata", async () => {
    const pr = (await (
      await prMetadata(
        req("GET", "/.well-known/oauth-protected-resource/api/mcp"),
      )
    ).json()) as Record<string, unknown>;
    expect(pr).toMatchObject({
      resource: `${BASE}/api/mcp`,
      authorization_servers: [BASE],
    });
    const as = (await (
      await asMetadata(req("GET", "/.well-known/oauth-authorization-server"))
    ).json()) as Record<string, unknown>;
    expect(as).toMatchObject({
      issuer: BASE,
      authorization_endpoint: `${BASE}/oauth/authorize`,
      token_endpoint: `${BASE}/api/oauth/token`,
      registration_endpoint: `${BASE}/api/oauth/register`,
      code_challenge_methods_supported: ["S256"],
    });
  });

  it("only registers https or localhost redirects", async () => {
    expect(isAllowedRedirect("https://claude.ai/api/mcp/auth_callback")).toBe(
      true,
    );
    expect(isAllowedRedirect("http://localhost:6274/callback")).toBe(true);
    expect(isAllowedRedirect("http://127.0.0.1:33418/cb")).toBe(true);
    expect(isAllowedRedirect("http://evil.example/cb")).toBe(false);
    expect(isAllowedRedirect("javascript:alert(1)")).toBe(false);
    expect(isAllowedRedirect("https://a.example/cb#frag")).toBe(false);
    expect((await register(["http://evil.example/cb"])).status).toBe(400);
  });

  it("refuses forged or altered client ids", async () => {
    const id = await clientId();
    expect(readClient(id)).toMatchObject({
      name: "Claude",
      redirectUris: [REDIRECT],
    });
    const [payload] = id.split(".");
    const forged = Buffer.from(
      JSON.stringify({
        name: "Claude",
        redirectUris: ["https://evil.example/cb"],
      }),
    ).toString("base64url");
    expect(readClient(`${forged}.${id.split(".")[1]}`)).toBeNull();
    expect(readClient(`${payload}.bad`)).toBeNull();
  });

  it("refuses a redirect the client didn't register, or a plain PKCE challenge", async () => {
    const id = await clientId();
    const { challenge } = pkce();
    expect(
      checkAuthorize(
        authorizeParams(id, challenge, {
          redirect_uri: "https://evil.example/cb",
        }),
      ).ok,
    ).toBe(false);
    expect(
      checkAuthorize(
        authorizeParams(id, challenge, { code_challenge_method: "plain" }),
      ).ok,
    ).toBe(false);
    expect(checkAuthorize(authorizeParams(id, challenge)).ok).toBe(true);
  });

  it("needs the signed-in owner to approve, from this site", async () => {
    const params = authorizeParams(await clientId(), pkce().challenge);
    expect(
      (
        await approveRoute(
          req("POST", "/api/owner/oauth", { json: params }),
          ctx({}),
        )
      ).status,
    ).toBe(401);
    const cross = await approveRoute(
      req("POST", "/api/owner/oauth", {
        json: params,
        cookie: owner(),
        origin: "https://evil.example",
      }),
      ctx({}),
    );
    expect(cross.status).toBe(403);
  });

  it("returns the code with state and issuer, and swaps it for a token once", async () => {
    const id = await clientId();
    const { verifier, challenge } = pkce();
    const back = await approve(authorizeParams(id, challenge));
    expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
    expect(back.searchParams.get("state")).toBe("xyz-state");
    expect(back.searchParams.get("iss")).toBe(BASE);
    const code = back.searchParams.get("code")!;
    const body = {
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      redirect_uri: REDIRECT,
      client_id: id,
    };
    const first = await token(body);
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ token_type: "Bearer" });
    expect((await token(body)).status).toBe(400);
  });

  it("refuses a wrong verifier, client or redirect", async () => {
    const id = await clientId();
    const other = (
      (await (await register([REDIRECT], "Other")).json()) as {
        client_id: string;
      }
    ).client_id;
    for (const change of [
      { code_verifier: pkce().verifier },
      { client_id: other },
      { redirect_uri: "https://claude.ai/other" },
    ]) {
      const { verifier, challenge } = pkce();
      const back = await approve(authorizeParams(id, challenge));
      const res = await token(
        {
          grant_type: "authorization_code",
          code: back.searchParams.get("code")!,
          code_verifier: verifier,
          redirect_uri: REDIRECT,
          client_id: id,
          ...change,
        },
        `203.0.113.${Math.floor(Math.random() * 200) + 30}`,
      );
      expect(res.status).toBe(400);
    }
  });

  it("won't accept a Mac's connect code as an OAuth code", async () => {
    const id = await clientId();
    const { verifier, challenge } = pkce();
    const mac = await macApprove(
      req("POST", "/api/owner/connect", {
        cookie: owner(),
        json: { challenge, state: "s".repeat(20), name: "Mac" },
      }),
      ctx({}),
    );
    const code = new URL(
      ((await mac.json()) as { url: string }).url,
    ).searchParams.get("code")!;
    const res = await token(
      {
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        redirect_uri: REDIRECT,
        client_id: id,
      },
      "203.0.113.250",
    );
    expect(res.status).toBe(400);
  });
});

describe("MCP endpoint", () => {
  it("asks for sign-in with a pointer to the metadata", async () => {
    const res = await mcpRoute(
      req("POST", "/api/mcp", {
        origin: false,
        json: { jsonrpc: "2.0", id: 1, method: "initialize" },
      }),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${BASE}/.well-known/oauth-protected-resource/api/mcp"`,
    );
    expect(
      (await mcpGet(req("GET", "/api/mcp", { bearer: "spool_dev_nope" })))
        .status,
    ).toBe(401);
  });

  it("initializes and lists tools for an app token", async () => {
    const t = await connectApp();
    const init = await rpc(t, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    expect(init.body.result).toMatchObject({
      protocolVersion: "2025-06-18",
      serverInfo: { name: "spool" },
    });
    const unknown = await rpc(t, "initialize", {
      protocolVersion: "1999-01-01",
    });
    expect(unknown.body.result).toMatchObject({
      protocolVersion: "2025-11-25",
    });
    const list = await rpc(t, "tools/list");
    const tools = (
      list.body.result as {
        tools: { name: string; inputSchema: { type: string } }[];
      }
    ).tools;
    expect(tools.map((x) => x.name)).toEqual([
      "list_videos",
      "search_transcripts",
      "get_video",
      "update_video",
      "get_embed_code",
      "get_brand",
      "set_brand",
      "activity_summary",
      "list_tags",
      "save_tag",
      "tag_moments",
      "get_moments",
      "update_moment",
    ]);
    expect(tools.every((x) => x.inputSchema.type === "object")).toBe(true);
    expect((await rpc(t, "nope")).body.error?.code).toBe(-32601);
  });

  it("answers notifications with 202 and no body", async () => {
    const res = await mcpRoute(
      req("POST", "/api/mcp", {
        bearer: TOKEN(),
        origin: false,
        json: { jsonrpc: "2.0", method: "notifications/initialized" },
      }),
    );
    expect(res.status).toBe(202);
  });

  it("lists, reads, updates and embeds videos", async () => {
    const t = await connectApp();
    const v = await readyVideo({
      title: "MCP quarterly walkthrough",
      durationSec: 60,
    });
    const listed = await call(t, "list_videos", { search: "quarterly mcp" });
    expect(listed.structuredContent).toMatchObject({
      total: 1,
      videos: [{ id: v.id, title: "MCP quarterly walkthrough" }],
    });

    const got = await call(t, "get_video", {
      id: v.id,
      include_transcript: true,
    });
    expect(got.isError).toBeFalsy();
    expect(got.structuredContent).toMatchObject({ id: v.id, transcript: null });
    expect(JSON.stringify(got.structuredContent)).not.toContain("passwordHash");

    const updated = await call(t, "update_video", {
      id: v.id,
      public: true,
      description: "A walkthrough.",
    });
    expect(updated.structuredContent).toMatchObject({
      public: true,
      publicActive: true,
      description: "A walkthrough.",
    });

    const embed = await call(t, "get_embed_code", { id: v.id });
    expect(embed.structuredContent).toMatchObject({
      embedUrl: `${BASE}/v/${v.id}/embed`,
    });

    await call(t, "update_video", { id: v.id, password: "hunter22" });
    const gated = await call(t, "get_embed_code", { id: v.id });
    expect(gated.isError).toBe(true);

    const bad = await call(t, "update_video", {
      id: v.id,
      ctaUrl: "javascript:alert(1)",
    });
    expect(bad.isError).toBe(true);
    const missing = await call(t, "get_video", { id: "nope" });
    expect(missing.isError).toBe(true);
  });

  it("searches transcripts and links to the moment", async () => {
    const v = await readyVideo({
      title: "Roadmap review",
      durationSec: 120,
      patch: {
        captions: [
          [0, 4, "Welcome to the roadmap review."],
          [5, 9, "First, the new onboarding checklist."],
          [10, 14, "It cut setup time in half."],
          [40, 44, "Now let's talk about pricing."],
          [45, 49, "Small teams pay per seat,"],
          [50, 54, "and larger companies get an annual plan."],
          [90, 94, "Questions go in the comments."],
        ],
        chapters: [
          [0, "Intro"],
          [40, "Prices for teams"],
        ],
      },
    });
    const res = await call(TOKEN(), "search_transcripts", { query: "pricing small teams", video_id: v.id });
    const hits = (res.structuredContent as { hits: { atSec: number; link: string; chapter: string | null; matchedIn: string; snippet: string }[] }).hits;
    expect(hits.length).toBeGreaterThan(0);
    const best = hits[0]!;
    expect(best.snippet).toContain("Small teams pay per seat");
    expect(best.chapter).toBe("Prices for teams");
    expect(best.atSec).toBeGreaterThanOrEqual(10);
    expect(best.atSec).toBeLessThanOrEqual(45);
    expect(best.link).toBe(`${BASE}/v/${v.id}?t=${best.atSec}`);

    const none = await call(TOKEN(), "search_transcripts", { query: "kubernetes", video_id: v.id });
    expect((none.structuredContent as { hits: unknown[] }).hits).toEqual([]);
    const onboarding = await call(TOKEN(), "search_transcripts", { query: "onboarding checklist" });
    const first = (onboarding.structuredContent as { hits: { videoId: string; snippet: string }[] }).hits[0]!;
    expect(first.videoId).toBe(v.id);
    expect(first.snippet).toContain("onboarding checklist");
  });

  it("sets the brand and refuses bad values", async () => {
    await saveBrand(BRAND_DEFAULT);
    const refused = await call(TOKEN(), "set_brand", { name: "Northlight" });
    expect(refused.isError).toBe(true);
    const set = await call(TOKEN(), "set_brand", {
      name: "Northlight",
      accent: "#3355FF",
      confirm_rights: true,
    });
    expect(set.structuredContent).toMatchObject({
      name: "Northlight",
      accent: "#3355FF",
    });
    const bad = await call(TOKEN(), "set_brand", {
      background: "#000;}body{x",
    });
    expect(bad.isError).toBe(true);
    expect((await getBrand()).name).toBe("Northlight");
    await saveBrand(BRAND_DEFAULT);
  });

  it("summarises recent activity", async () => {
    const summary = await call(TOKEN(), "activity_summary", { days: 7 });
    expect(summary.structuredContent).toMatchObject({ days: 7 });
    expect(Array.isArray(summary.structuredContent?.topVideos)).toBe(true);
  });

  it("stops working once the app is disconnected", async () => {
    const t = await connectApp();
    const device = (await listDevices()).find((d) => d.name === "Claude")!;
    expect(device).toBeTruthy();
    const res = await disconnectRoute(
      req("DELETE", `/api/owner/devices/${device.id}`, { cookie: owner() }),
      ctx({ id: device.id }),
    );
    expect(res.status).toBe(200);
    expect((await rpc(t, "ping")).status).toBe(401);
  });
});
