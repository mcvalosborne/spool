import { env } from "./env";
import { hmac, safeEqual } from "./crypto";

export const OWNER_COOKIE = "spool_owner";
/** Holds state, PKCE verifier and nonce between "Sign in with Google" and the callback. */
export const GOOGLE_FLOW_COOKIE = "spool_google";
const GOOGLE_FLOW_PATH = "/api/owner/google";
export const viewerCookieName = (videoId: string) => `spool_v_${videoId}`;

const OWNER_TTL_SEC = 30 * 24 * 3600;
const VIEWER_TTL_SEC = 7 * 24 * 3600;
const GOOGLE_FLOW_TTL_SEC = 10 * 60;

interface OwnerPayload {
  k: "o";
  exp: number;
  tag: string;
}
interface GoogleFlowPayload {
  k: "g";
  /** OAuth state */
  s: string;
  /** PKCE code verifier */
  cv: string;
  nonce: string;
  /** where to go after sign-in */
  n: string;
  exp: number;
}
interface ViewerPayload {
  k: "v";
  v: string;
  e: string | null;
  /** true when the email was proven with a one-time code */
  ev?: boolean;
  exp: number;
  tag: string;
}

function sign(payload: object): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${hmac("cookie", body)}`;
}

function verify<T extends { exp: number }>(token: string | undefined | null): T | null {
  if (!token) return null;
  const dot = token.indexOf(".");
  if (dot < 1) return null;
  const body = token.slice(0, dot);
  if (!safeEqual(token.slice(dot + 1), hmac("cookie", body))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T;
    if (typeof payload.exp !== "number" || payload.exp < Date.now() / 1000) return null;
    return payload;
  } catch {
    return null;
  }
}

/**
 * Changing OWNER_PASSWORD signs every existing dashboard cookie out.
 * With Google sign-in on, so does changing OWNER_GOOGLE_EMAILS: removing an address ends its sessions.
 */
const ownerTag = () => {
  const { ownerPassword, google } = env();
  const material = google ? `${ownerPassword}\ngoogle:${google.allowedEmails.join(",")}` : ownerPassword;
  return hmac("owner-tag", material).slice(0, 16);
};
/** Changing or clearing a video password invalidates earlier unlock cookies. */
const gateTag = (passwordHash: string | null) => (passwordHash ? hmac("gate-tag", passwordHash).slice(0, 16) : "");

export function createOwnerToken(): string {
  const payload: OwnerPayload = { k: "o", exp: Math.floor(Date.now() / 1000) + OWNER_TTL_SEC, tag: ownerTag() };
  return sign(payload);
}

export function isOwnerToken(token: string | undefined | null): boolean {
  const p = verify<OwnerPayload>(token);
  return !!p && p.k === "o" && safeEqual(p.tag, ownerTag());
}

export function createViewerToken(
  videoId: string,
  passwordHash: string | null,
  email: string | null,
  emailVerified = false,
): string {
  const payload: ViewerPayload = {
    k: "v",
    v: videoId,
    e: email,
    ev: !!email && emailVerified,
    exp: Math.floor(Date.now() / 1000) + VIEWER_TTL_SEC,
    tag: gateTag(passwordHash),
  };
  return sign(payload);
}

/** Returns the unlock details if the cookie is valid for this exact video and its current password. */
export function readViewerToken(
  token: string | undefined | null,
  videoId: string,
  passwordHash: string | null,
): { email: string | null; emailVerified: boolean } | null {
  const p = verify<ViewerPayload>(token);
  if (!p || p.k !== "v" || p.v !== videoId) return null;
  if (!safeEqual(p.tag, gateTag(passwordHash))) return null;
  const email = typeof p.e === "string" ? p.e : null;
  return { email, emailVerified: !!email && p.ev === true };
}

export function parseCookies(header: string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 1) continue;
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (!(name in out)) {
      try {
        out[name] = decodeURIComponent(value);
      } catch {
        out[name] = value;
      }
    }
  }
  return out;
}

export function cookieHeader(name: string, value: string, maxAgeSec: number, path = "/"): string {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, "HttpOnly", "SameSite=Lax", `Max-Age=${maxAgeSec}`];
  if (env().isProduction) parts.push("Secure");
  return parts.join("; ");
}

export interface GoogleFlow {
  state: string;
  codeVerifier: string;
  nonce: string;
  next: string;
}

/** Short-lived, signed, scoped to the Google routes. SameSite=Lax still sends it on Google's top-level redirect back. */
export function googleFlowCookie(flow: GoogleFlow): string {
  const payload: GoogleFlowPayload = {
    k: "g",
    s: flow.state,
    cv: flow.codeVerifier,
    nonce: flow.nonce,
    n: flow.next,
    exp: Math.floor(Date.now() / 1000) + GOOGLE_FLOW_TTL_SEC,
  };
  return cookieHeader(GOOGLE_FLOW_COOKIE, sign(payload), GOOGLE_FLOW_TTL_SEC, GOOGLE_FLOW_PATH);
}

export const clearGoogleFlowCookie = () => cookieHeader(GOOGLE_FLOW_COOKIE, "", 0, GOOGLE_FLOW_PATH);

/** The signed, unexpired flow cookie, or null. */
export function readGoogleFlow(token: string | undefined | null): GoogleFlow | null {
  const p = verify<GoogleFlowPayload>(token);
  if (!p || p.k !== "g") return null;
  if (![p.s, p.cv, p.nonce, p.n].every((x) => typeof x === "string" && x.length > 0)) return null;
  return { state: p.s, codeVerifier: p.cv, nonce: p.nonce, next: p.n };
}

export const ownerCookie = () => cookieHeader(OWNER_COOKIE, createOwnerToken(), OWNER_TTL_SEC);
export const clearOwnerCookie = () => cookieHeader(OWNER_COOKIE, "", 0);
export const viewerCookie = (videoId: string, passwordHash: string | null, email: string | null, emailVerified = false) =>
  cookieHeader(viewerCookieName(videoId), createViewerToken(videoId, passwordHash, email, emailVerified), VIEWER_TTL_SEC);
