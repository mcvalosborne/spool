import { redeemConnectCode } from "@/lib/devices";
import { ipHash, json, route } from "@/lib/http";
import { CORS, readClient, SCOPE } from "@/lib/oauth";
import { CONNECT_LIMIT, isLimited, recordHit } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

const oauthError = (error: string, description: string, status = 400) =>
  json({ error, error_description: description }, status, CORS);

/** Read form-encoded (the OAuth norm) or JSON token requests. */
async function readParams(req: Request): Promise<Record<string, string>> {
  const text = (await req.text()).slice(0, 16 * 1024);
  if ((req.headers.get("content-type") ?? "").includes("application/json")) {
    try {
      const raw = JSON.parse(text) as Record<string, unknown>;
      return Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === "string")) as Record<string, string>;
    } catch {
      return {};
    }
  }
  return Object.fromEntries(new URLSearchParams(text));
}

/** Swap the one-time code and PKCE verifier for a token. */
export const POST = route(async (req) => {
  const key = ipHash(req);
  if (await isLimited(CONNECT_LIMIT, key)) return oauthError("slow_down", "Too many attempts. Try again later.", 429);
  const p = await readParams(req);
  if (p.grant_type !== "authorization_code") {
    return oauthError("unsupported_grant_type", "Only authorization_code is supported.");
  }
  const client = readClient(p.client_id);
  if (!client) return oauthError("invalid_client", "Unknown client_id.", 401);
  if (!p.code || !p.code_verifier || !/^[A-Za-z0-9._~-]{43,128}$/.test(p.code_verifier) || !p.redirect_uri) {
    return oauthError("invalid_request", "Send code, code_verifier, redirect_uri and client_id.");
  }
  const result = await redeemConnectCode(p.code, p.code_verifier, {
    clientId: p.client_id!,
    redirectUri: p.redirect_uri,
  });
  if (!result) {
    await recordHit(CONNECT_LIMIT, key);
    return oauthError("invalid_grant", "The code is wrong, expired or already used.");
  }
  return json({ access_token: result.token, token_type: "Bearer", scope: SCOPE }, 200, CORS);
});
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
