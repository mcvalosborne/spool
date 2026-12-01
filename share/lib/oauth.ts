import { z } from "zod";
import { hmac, safeEqual } from "./crypto";

/**
 * OAuth 2.1 for AI apps (MCP clients such as Claude) connecting to this site.
 *
 * - Dynamic client registration is stateless: the client_id is the client's name and
 *   redirect addresses, signed with SESSION_SECRET, so nothing is stored until the owner approves.
 * - The owner approves on /oauth/authorize while signed in. That makes a one-time code
 *   (the same table the Mac's Connect flow uses), bound to the client and redirect address.
 * - The code plus the PKCE verifier buys a token that works like a connected Mac's. It shows
 *   in the dashboard's connected list, and Disconnect revokes it.
 */

export const MCP_PATH = "/api/mcp";
export const SCOPE = "spool";

const MAX_REDIRECTS = 5;

/** https anywhere, or http only on this machine (desktop apps listen on a local port). */
export function isAllowedRedirect(uri: string): boolean {
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.hash || u.username || u.password) return false;
  if (u.protocol === "https:") return true;
  return (
    u.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)
  );
}

export const registerSchema = z.object({
  redirect_uris: z.array(z.string().max(500)).min(1).max(MAX_REDIRECTS),
  client_name: z.string().max(200).optional(),
});

interface ClientInfo {
  name: string;
  redirectUris: string[];
}

const cleanName = (s: string | undefined) =>
  (s ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60) || "AI app";

/** Sign a client's details into its client_id. */
export function registerClient(
  input: z.infer<typeof registerSchema>,
): { clientId: string; info: ClientInfo } | null {
  if (!input.redirect_uris.every(isAllowedRedirect)) return null;
  const info: ClientInfo = {
    name: cleanName(input.client_name),
    redirectUris: input.redirect_uris,
  };
  const payload = Buffer.from(JSON.stringify(info)).toString("base64url");
  return { clientId: `${payload}.${hmac("oauth-client", payload)}`, info };
}

/** The details inside a client_id, or null when it wasn't signed by this site. */
export function readClient(clientId: unknown): ClientInfo | null {
  if (typeof clientId !== "string" || clientId.length > 4000) return null;
  const [payload, sig, extra] = clientId.split(".");
  if (!payload || !sig || extra !== undefined) return null;
  if (!safeEqual(sig, hmac("oauth-client", payload))) return null;
  try {
    const info = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as ClientInfo;
    if (typeof info.name !== "string" || !Array.isArray(info.redirectUris))
      return null;
    return info;
  } catch {
    return null;
  }
}

/** What /oauth/authorize receives. */
export const authorizeSchema = z.object({
  response_type: z.literal("code"),
  client_id: z.string().min(10).max(4000),
  redirect_uri: z.string().max(500),
  code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  code_challenge_method: z.literal("S256"),
  state: z.string().max(500).optional(),
  scope: z.string().max(200).optional(),
  resource: z.string().max(500).optional(),
});
export type AuthorizeRequest = z.infer<typeof authorizeSchema>;

export type CheckedAuthorize =
  | { ok: true; request: AuthorizeRequest; client: ClientInfo }
  | { ok: false; reason: string };

/** Validate an authorize request: signed client, a redirect it registered, PKCE S256. */
export function checkAuthorize(raw: Record<string, unknown>): CheckedAuthorize {
  const parsed = authorizeSchema.safeParse(raw);
  if (!parsed.success)
    return {
      ok: false,
      reason:
        "The sign-in request is incomplete or uses an unsupported method.",
    };
  const client = readClient(parsed.data.client_id);
  if (!client)
    return {
      ok: false,
      reason:
        "This app isn't registered with this site. Start again from the app.",
    };
  if (!client.redirectUris.includes(parsed.data.redirect_uri)) {
    return {
      ok: false,
      reason: "The app asked to return to an address it didn't register.",
    };
  }
  return { ok: true, request: parsed.data, client };
}

/** The redirect back to the app after approval. */
export function approvedRedirect(
  request: AuthorizeRequest,
  code: string,
  issuer: string,
): string {
  const url = new URL(request.redirect_uri);
  url.searchParams.set("code", code);
  if (request.state !== undefined) url.searchParams.set("state", request.state);
  url.searchParams.set("iss", issuer);
  return url.toString();
}

/** RFC 9728: tells MCP clients where to sign in. */
export function protectedResourceMetadata(base: string) {
  return {
    resource: `${base}${MCP_PATH}`,
    authorization_servers: [base],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: "Spool",
  };
}

/** RFC 8414: the sign-in endpoints. */
export function authorizationServerMetadata(base: string) {
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/api/oauth/token`,
    registration_endpoint: `${base}/api/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [SCOPE],
    authorization_response_iss_parameter_supported: true,
  };
}

/** Bearer challenge that points MCP clients at the metadata above. */
export function bearerChallenge(base: string): string {
  return `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource${MCP_PATH}"`;
}

/** Open CORS for the token-only endpoints: no cookies are read there. */
export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id",
  "Access-Control-Max-Age": "86400",
};
