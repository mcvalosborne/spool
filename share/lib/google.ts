import { createHash, randomBytes } from "node:crypto";
import { safeEqual } from "./crypto";
import type { GoogleConfig } from "./env";

/** Owner-only "Sign in with Google": OAuth 2.0 authorization code flow with state, PKCE (S256) and a nonce. */

export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);
/** Allowed clock difference with Google, in seconds. */
const CLOCK_SKEW_SEC = 60;

export const GOOGLE_CALLBACK_PATH = "/api/owner/google/callback";

export const randomToken = () => randomBytes(32).toString("base64url");
export const pkceChallenge = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

export function googleAuthUrl(
  config: GoogleConfig,
  redirectUri: string,
  flow: { state: string; codeVerifier: string; nonce: string },
): string {
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email",
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: pkceChallenge(flow.codeVerifier),
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

export type GoogleResult =
  | { ok: true; email: string }
  | { ok: false; reason: "exchange_failed" | "bad_token" | "unverified" | "not_allowed" };

interface IdTokenClaims {
  iss?: unknown;
  aud?: unknown;
  exp?: unknown;
  iat?: unknown;
  nonce?: unknown;
  email?: unknown;
  email_verified?: unknown;
}

function decodeJwtPayload(jwt: string): IdTokenClaims | null {
  const parts = jwt.split(".");
  if (parts.length !== 3) return null;
  try {
    const claims = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")) as unknown;
    return claims && typeof claims === "object" ? (claims as IdTokenClaims) : null;
  } catch {
    return null;
  }
}

/**
 * Swap the code for tokens and check the ID token's claims.
 * The ID token comes straight from Google's token endpoint over TLS, in a request authenticated with the
 * client secret, so its signature does not need checking (OpenID Connect Core 3.1.3.7).
 * iss, aud, exp, iat and nonce are still checked, then email_verified and the allowlist.
 */
export async function exchangeGoogleCode(
  config: GoogleConfig,
  redirectUri: string,
  code: string,
  codeVerifier: string,
  nonce: string,
): Promise<GoogleResult> {
  let tokens: { id_token?: unknown };
  try {
    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code_verifier: codeVerifier,
      }).toString(),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.error(`[spool] Google token exchange failed with HTTP ${res.status}`);
      return { ok: false, reason: "exchange_failed" };
    }
    tokens = (await res.json()) as { id_token?: unknown };
  } catch (err) {
    console.error("[spool] Google token exchange failed:", err instanceof Error ? err.message : err);
    return { ok: false, reason: "exchange_failed" };
  }

  const claims = typeof tokens?.id_token === "string" ? decodeJwtPayload(tokens.id_token) : null;
  if (!claims) return { ok: false, reason: "bad_token" };

  const now = Date.now() / 1000;
  const audOk = Array.isArray(claims.aud) ? claims.aud.includes(config.clientId) : claims.aud === config.clientId;
  const issOk = typeof claims.iss === "string" && GOOGLE_ISSUERS.has(claims.iss);
  const expOk = typeof claims.exp === "number" && claims.exp + CLOCK_SKEW_SEC > now;
  const iatOk = claims.iat === undefined || (typeof claims.iat === "number" && claims.iat - CLOCK_SKEW_SEC < now);
  const nonceOk = typeof claims.nonce === "string" && safeEqual(claims.nonce, nonce);
  if (!audOk || !issOk || !expOk || !iatOk || !nonceOk || typeof claims.email !== "string") {
    return { ok: false, reason: "bad_token" };
  }

  if (claims.email_verified !== true && claims.email_verified !== "true") return { ok: false, reason: "unverified" };

  const email = claims.email.trim().toLowerCase();
  if (!config.allowedEmails.includes(email)) return { ok: false, reason: "not_allowed" };
  return { ok: true, email };
}
