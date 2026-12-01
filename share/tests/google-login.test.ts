import { createHash } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as startRoute } from "@/app/api/owner/google/start/route";
import { GET as callbackRoute } from "@/app/api/owner/google/callback/route";
import { POST as loginRoute } from "@/app/api/owner/login/route";
import { assertStartupEnv, googleConfig, googleProblems, secretProblems } from "@/lib/env";
import { GOOGLE_TOKEN_URL } from "@/lib/google";
import { GOOGLE_FLOW_COOKIE, isOwnerToken, OWNER_COOKIE, parseCookies, readGoogleFlow } from "@/lib/session";
import { BASE, cookieFrom, ctx, req } from "./helpers";

const CLIENT_ID = "test-client.apps.googleusercontent.com";
const PASSWORD = process.env.OWNER_PASSWORD!;

function turnGoogleOn() {
  process.env.GOOGLE_CLIENT_ID = CLIENT_ID;
  process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
  process.env.OWNER_GOOGLE_EMAILS = " Owner@Example.com , second@example.com";
}
function turnGoogleOff() {
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
  delete process.env.OWNER_GOOGLE_EMAILS;
}

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const idToken = (claims: Record<string, unknown>) => `${b64({ alg: "RS256", typ: "JWT" })}.${b64(claims)}.c2ln`;

/** Start the flow, then return the flow cookie, the state Google would echo back, and the stored flow. */
async function start(next?: string) {
  const res = await startRoute(req("GET", `/api/owner/google/start${next ? `?next=${encodeURIComponent(next)}` : ""}`), ctx({}));
  expect(res.status).toBe(303);
  const location = new URL(res.headers.get("location")!);
  const cookie = cookieFrom(res);
  const flow = readGoogleFlow(parseCookies(cookie)[GOOGLE_FLOW_COOKIE])!;
  expect(flow).not.toBeNull();
  return { res, location, cookie, flow, state: location.searchParams.get("state")! };
}

/** Google's token endpoint answering with an ID token carrying these claims. */
function mockGoogle(claims: Record<string, unknown> | null, status = 200) {
  const fetchMock = vi.fn<(url: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () =>
    claims === null
      ? new Response(JSON.stringify({ error: "invalid_grant" }), { status: status === 200 ? 400 : status })
      : new Response(JSON.stringify({ access_token: "ya29.x", id_token: idToken(claims), token_type: "Bearer" }), {
          status,
          headers: { "content-type": "application/json" },
        }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const goodClaims = (nonce: string, extra: Record<string, unknown> = {}) => ({
  iss: "https://accounts.google.com",
  aud: CLIENT_ID,
  sub: "1234567890",
  email: "owner@example.com",
  email_verified: true,
  nonce,
  iat: Math.floor(Date.now() / 1000),
  exp: Math.floor(Date.now() / 1000) + 3600,
  ...extra,
});

async function callback(cookie: string | undefined, query: Record<string, string>) {
  return callbackRoute(req("GET", `/api/owner/google/callback?${new URLSearchParams(query)}`, { cookie }), ctx({}));
}

function expectLoginError(res: Response, error: string) {
  expect(res.status).toBe(303);
  const location = new URL(res.headers.get("location")!);
  expect(location.origin).toBe(BASE);
  expect(location.pathname).toBe("/login");
  expect(location.searchParams.get("error")).toBe(error);
  const cookies = res.headers.getSetCookie();
  expect(cookies.some((c) => c.startsWith(`${OWNER_COOKIE}=`))).toBe(false);
  // the flow cookie is always cleared, so a state works once
  expect(cookies.some((c) => c.startsWith(`${GOOGLE_FLOW_COOKIE}=;`) && c.includes("Max-Age=0"))).toBe(true);
}

beforeEach(turnGoogleOn);
afterEach(() => {
  vi.unstubAllGlobals();
  process.env.OWNER_PASSWORD = PASSWORD;
});
afterAll(turnGoogleOff);

describe("Google sign-in: start", () => {
  it("sends the browser to Google with state, nonce and an S256 PKCE challenge", async () => {
    const { res, location, flow, state } = await start("/connect?x=1");
    expect(location.origin + location.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    const q = location.searchParams;
    expect(q.get("client_id")).toBe(CLIENT_ID);
    expect(q.get("redirect_uri")).toBe(`${BASE}/api/owner/google/callback`);
    expect(q.get("response_type")).toBe("code");
    expect(q.get("scope")).toBe("openid email");
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(q.get("nonce")).toBe(flow.nonce);
    expect(q.get("code_challenge_method")).toBe("S256");
    expect(q.get("code_challenge")).toBe(createHash("sha256").update(flow.codeVerifier).digest("base64url"));
    expect(q.get("code_challenge")).not.toBe(flow.codeVerifier);
    expect(flow.state).toBe(state);
    expect(flow.next).toBe("/connect?x=1");
    // the verifier and client secret never go to the browser in the URL
    expect(location.toString()).not.toContain(flow.codeVerifier);
    expect(location.toString()).not.toContain("test-client-secret");

    const setCookie = res.headers.get("set-cookie")!;
    expect(setCookie).toContain("Path=/api/owner/google");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toMatch(/Max-Age=600\b/);
  });

  it("uses a fresh state and verifier every time and drops unsafe next paths", async () => {
    const a = await start("//evil.example");
    const b = await start();
    expect(a.state).not.toBe(b.state);
    expect(a.flow.codeVerifier).not.toBe(b.flow.codeVerifier);
    expect(a.flow.next).toBe("/dashboard");
  });

  it("is off when Google is not fully set up", async () => {
    delete process.env.OWNER_GOOGLE_EMAILS;
    expect((await startRoute(req("GET", "/api/owner/google/start"), ctx({}))).status).toBe(404);
    expect((await callback(undefined, { code: "c", state: "s" })).status).toBe(404);
  });
});

describe("Google sign-in: callback", () => {
  it("rejects a state that does not match the flow cookie", async () => {
    const { cookie, flow } = await start();
    const fetchMock = mockGoogle(goodClaims(flow.nonce));
    expectLoginError(await callback(cookie, { code: "auth-code", state: "not-the-state" }), "google_state");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a callback with no flow cookie, or a forged one", async () => {
    const { state, flow } = await start();
    const fetchMock = mockGoogle(goodClaims(flow.nonce));
    expectLoginError(await callback(undefined, { code: "auth-code", state }), "google_state");
    expectLoginError(await callback(`${GOOGLE_FLOW_COOKIE}=${b64({ k: "g" })}.bad`, { code: "auth-code", state }), "google_state");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects an email that is not on the allowlist", async () => {
    const { cookie, state, flow } = await start();
    mockGoogle(goodClaims(flow.nonce, { email: "stranger@example.com" }));
    expectLoginError(await callback(cookie, { code: "auth-code", state }), "google_not_allowed");
  });

  it("rejects an unverified email, even on the allowlist", async () => {
    for (const email_verified of [false, "false", undefined]) {
      const { cookie, state, flow } = await start();
      mockGoogle(goodClaims(flow.nonce, { email_verified }));
      expectLoginError(await callback(cookie, { code: "auth-code", state }), "google_unverified");
    }
  });

  it("rejects ID tokens for another client, issuer or nonce, and expired ones", async () => {
    const bad: Array<Record<string, unknown>> = [
      { aud: "someone-else.apps.googleusercontent.com" },
      { iss: "https://evil.example" },
      { nonce: "replayed-nonce" },
      { exp: Math.floor(Date.now() / 1000) - 3600 },
      { email: undefined },
    ];
    for (const extra of bad) {
      const { cookie, state, flow } = await start();
      mockGoogle(goodClaims(flow.nonce, extra));
      expectLoginError(await callback(cookie, { code: "auth-code", state }), "google_failed");
    }
  });

  it("handles a refused code exchange and a cancelled consent screen", async () => {
    const { cookie, state } = await start();
    mockGoogle(null, 400);
    expectLoginError(await callback(cookie, { code: "auth-code", state }), "google_failed");
    const fetchMock = mockGoogle(null);
    expectLoginError(await callback(cookie, { error: "access_denied", state }), "google_cancelled");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("signs in an allowed, verified email with the same owner session as the password login", async () => {
    const { cookie, state, flow } = await start("/connect?challenge=abc");
    const fetchMock = mockGoogle(goodClaims(flow.nonce, { email: "OWNER@example.COM", email_verified: "true" }));
    const res = await callback(cookie, { code: "auth-code", state });

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`${BASE}/connect?challenge=abc`);
    const owner = parseCookies(cookieFrom(res))[OWNER_COOKIE];
    expect(isOwnerToken(owner)).toBe(true);
    const ownerSetCookie = res.headers.getSetCookie().find((c) => c.startsWith(`${OWNER_COOKIE}=`))!;
    expect(ownerSetCookie).toContain("HttpOnly");
    expect(ownerSetCookie).toContain("Path=/;");

    // code exchanged server-side with the PKCE verifier and the same redirect URI
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe(GOOGLE_TOKEN_URL);
    expect(init?.method).toBe("POST");
    const form = new URLSearchParams(String(init?.body));
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(form.get("code")).toBe("auth-code");
    expect(form.get("code_verifier")).toBe(flow.codeVerifier);
    expect(form.get("client_id")).toBe(CLIENT_ID);
    expect(form.get("client_secret")).toBe("test-client-secret");
    expect(form.get("redirect_uri")).toBe(`${BASE}/api/owner/google/callback`);

    // removing the address from the allowlist ends that session
    process.env.OWNER_GOOGLE_EMAILS = "second@example.com";
    expect(isOwnerToken(owner)).toBe(false);
  });
});

describe("password sign-in alongside Google", () => {
  it("still works when OWNER_PASSWORD is set", async () => {
    const res = await loginRoute(req("POST", "/api/owner/login", { json: { password: PASSWORD }, ip: "10.7.0.1" }), ctx({}));
    expect(res.status).toBe(200);
    expect(isOwnerToken(parseCookies(cookieFrom(res))[OWNER_COOKIE])).toBe(true);
  });

  it("is off when OWNER_PASSWORD is unset and Google is set up", async () => {
    delete process.env.OWNER_PASSWORD;
    const res = await loginRoute(req("POST", "/api/owner/login", { json: { password: "anything" }, ip: "10.7.0.2" }), ctx({}));
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: "password_off" });
  });
});

describe("Google config", () => {
  const secrets = { SPOOL_API_TOKEN: "x".repeat(16), SESSION_SECRET: "z".repeat(16) };
  const google = { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret", OWNER_GOOGLE_EMAILS: "A@b.co, a@b.co,c@d.co" };

  const pe = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;

  it("parses the allowlist case-insensitively and needs all three variables", () => {
    expect(googleConfig(pe(google))?.allowedEmails).toEqual(["a@b.co", "c@d.co"]);
    expect(googleConfig(pe({ ...google, OWNER_GOOGLE_EMAILS: " , " }))).toBeNull();
    expect(googleConfig(pe({ ...google, GOOGLE_CLIENT_SECRET: "" }))).toBeNull();
  });

  it("lets OWNER_PASSWORD be left out only when Google is set up", () => {
    expect(secretProblems(pe({ ...secrets, ...google, NODE_ENV: "test" }))).toEqual([]);
    expect(secretProblems(pe({ ...secrets, NODE_ENV: "test" }))).toEqual(["OWNER_PASSWORD"]);
    expect(secretProblems(pe({ ...secrets, ...google, NODE_ENV: "test", OWNER_PASSWORD: "short" }))).toEqual([
      "OWNER_PASSWORD",
    ]);
  });

  it("refuses to start in production with a half-finished Google setup", () => {
    const base = { ...secrets, OWNER_PASSWORD: "y".repeat(16), NODE_ENV: "production" };
    expect(googleProblems(pe({ GOOGLE_CLIENT_ID: "id" }))).toEqual(["GOOGLE_CLIENT_SECRET", "OWNER_GOOGLE_EMAILS"]);
    expect(() => assertStartupEnv(pe({ ...base, GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "s" }))).toThrow(
      /OWNER_GOOGLE_EMAILS/,
    );
    expect(() => assertStartupEnv(pe({ ...base, ...google }))).not.toThrow();
    expect(() => assertStartupEnv(pe({ ...secrets, ...google, NODE_ENV: "production" }))).not.toThrow();
    expect(() => assertStartupEnv(pe(base))).not.toThrow();
  });
});
