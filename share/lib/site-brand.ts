import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { BRAND_FONTS, LOGO_MAX_CHARS } from "./brand";

/**
 * Reads a brand's look from its public homepage: name, colours, font and logo. Used to fill the
 * brand form for the owner to check; nothing is saved here.
 *
 * Fetching a URL the owner typed means guarding against requests into private networks (SSRF):
 * https only, every hop's address must be public, at most 3 redirects, small bodies, short timeouts.
 */

export class SiteError extends Error {}

const MAX_HTML = 1_500_000;
const MAX_CSS = 600_000;
const MAX_LOGO_BYTES = 100 * 1024;
const TIMEOUT_MS = 8000;

/** True for loopback, private, link-local, CGNAT, multicast and other non-public addresses. */
export function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (v === 6) {
    const x = ip.toLowerCase();
    if (x === "::" || x === "::1") return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(x);
    if (mapped) return isPrivateAddress(mapped[1]!);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(x);
  }
  return true;
}

async function assertPublic(url: URL): Promise<void> {
  if (url.protocol !== "https:")
    throw new SiteError("Use a web address starting with https://.");
  if (url.username || url.password)
    throw new SiteError("That address isn't allowed.");
  if (url.port && url.port !== "443")
    throw new SiteError("That address isn't allowed.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addrs = isIP(host)
    ? [{ address: host }]
    : await lookup(host, { all: true }).catch(() => []);
  if (addrs.length === 0)
    throw new SiteError("That website couldn't be found.");
  if (addrs.some((a) => isPrivateAddress(a.address)))
    throw new SiteError("That address isn't allowed.");
}

/** Hooks for tests: replace the network. */
export const net = {
  fetch: (url: string, init: RequestInit) => fetch(url, init),
  check: assertPublic,
};

async function get(
  raw: string,
  limit: number,
  accept: string,
): Promise<{ url: URL; type: string; body: Uint8Array }> {
  let url = new URL(raw);
  for (let hop = 0; hop < 4; hop++) {
    await net.check(url);
    const res = await net.fetch(url.toString(), {
      redirect: "manual",
      headers: {
        accept,
        "user-agent": "SpoolBrandReader/1.0 (+https://spool.cam)",
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      if (!next) throw new SiteError("The website redirected nowhere.");
      url = new URL(next, url);
      continue;
    }
    if (!res.ok) throw new SiteError(`The website answered ${res.status}.`);
    const declared = Number(res.headers.get("content-length") ?? "0");
    if (declared > limit)
      throw new SiteError("That page is too large to read.");
    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) {
          await reader.cancel();
          throw new SiteError("That page is too large to read.");
        }
        chunks.push(value);
      }
    }
    const body = new Uint8Array(size);
    let at = 0;
    for (const c of chunks) {
      body.set(c, at);
      at += c.byteLength;
    }
    return {
      url,
      type: (res.headers.get("content-type") ?? "").toLowerCase(),
      body,
    };
  }
  throw new SiteError("Too many redirects.");
}

const decode = (b: Uint8Array) =>
  new TextDecoder("utf-8", { fatal: false }).decode(b);

function attr(tag: string, name: string): string | null {
  const m = new RegExp(
    `\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`,
    "i",
  ).exec(tag);
  return m ? (m[2] ?? m[3] ?? m[4] ?? "").trim() : null;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function metaContent(html: string, key: string): string | null {
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const k = (attr(tag, "property") ?? attr(tag, "name") ?? "").toLowerCase();
    if (k === key) return decodeEntities(attr(tag, "content") ?? "") || null;
  }
  return null;
}

// ---- colours ----

function toHex(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  let m = /^#([0-9a-f]{3})$/.exec(s);
  if (m) return `#${[...m[1]!].map((c) => c + c).join("")}`;
  m = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/.exec(s);
  if (m) return `#${m[1]}`;
  m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(s);
  if (m)
    return `#${[m[1], m[2], m[3]].map((n) => Math.min(255, Number(n)).toString(16).padStart(2, "0")).join("")}`;
  return null;
}

function rgb(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [
    number,
    number,
    number,
  ];
}

/** 0..1: how colourful. Greys, whites and blacks score near 0. */
export function saturation(hex: string): number {
  const [r, g, b] = rgb(hex).map((n) => n / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === 0) return 0;
  const l = (max + min) / 2;
  if (l < 0.12 || l > 0.94) return 0;
  return (max - min) / (1 - Math.abs(2 * l - 1));
}

/** Most-used colourful colour in a stylesheet, weighting brand-ish custom properties. */
export function accentFromCss(css: string): string | null {
  const count = new Map<string, number>();
  for (const m of css.matchAll(
    /(--[\w-]*(?:primary|brand|accent|main)[\w-]*)\s*:\s*([^;}{]+)/gi,
  )) {
    const hex = toHex(m[2]!);
    if (hex && saturation(hex) > 0.35)
      count.set(hex, (count.get(hex) ?? 0) + 25);
  }
  for (const m of css.matchAll(
    /#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b|rgba?\([^)]*\)/g,
  )) {
    const hex = toHex(m[0]);
    if (hex && saturation(hex) > 0.35)
      count.set(hex, (count.get(hex) ?? 0) + 1);
  }
  let best: string | null = null;
  let most = 0;
  for (const [hex, n] of count) if (n > most) [best, most] = [hex, n];
  return best;
}

/** The colour set on `body` (or `html`/`:root`) for a property, if any. */
function bodyColour(
  css: string,
  prop: "background-color" | "background" | "color",
): string | null {
  for (const m of css.matchAll(
    /(?:^|[}\s,])(?:html|body|:root)\s*\{([^}]*)\}/gi,
  )) {
    const rule = new RegExp(`(?:^|;|\\s)${prop}\\s*:\\s*([^;]+)`, "i").exec(
      m[1]!,
    );
    if (rule) {
      const hex = toHex(rule[1]!.split(/\s/)[0]!);
      if (hex) return hex;
    }
  }
  return null;
}

function fontFrom(text: string): string {
  const lower = text.toLowerCase();
  // A Google Fonts link loads the family: family=Plus+Jakarta+Sans
  for (const f of BRAND_FONTS) {
    if (lower.includes(`family=${f.replace(/ /g, "+").toLowerCase()}`)) return f;
  }
  // Otherwise only the first family in a body/html/:root font-family counts.
  for (const m of text.matchAll(/(?:^|[}\s,])(?:html|body|:root)\s*\{([^}]*)\}/gi)) {
    const decl = /font-family\s*:\s*([^;]+)/i.exec(m[1]!);
    if (!decl) continue;
    const first = decl[1]!.split(",")[0]!.replace(/["']/g, "").trim().toLowerCase();
    const hit = BRAND_FONTS.find((f) => f.toLowerCase() === first);
    if (hit) return hit;
  }
  return "";
}

// ---- logo ----

interface LogoCandidate {
  url: string;
  why: string;
}

function logoCandidates(html: string, base: URL): LogoCandidate[] {
  const out: LogoCandidate[] = [];
  const abs = (u: string | null) => {
    if (!u || u.startsWith("data:")) return null;
    try {
      return new URL(decodeEntities(u), base).toString();
    } catch {
      return null;
    }
  };
  // An <img> that calls itself a logo is usually the real wordmark.
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const hint = `${attr(tag, "class") ?? ""} ${attr(tag, "alt") ?? ""} ${attr(tag, "src") ?? ""} ${attr(tag, "id") ?? ""}`;
    if (/logo/i.test(hint)) {
      const u = abs(attr(tag, "src"));
      if (u) out.push({ url: u, why: "logo image on the page" });
    }
    if (out.length >= 3) break;
  }
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    const rel = (attr(tag, "rel") ?? "").toLowerCase();
    const u = abs(attr(tag, "href"));
    if (!u) continue;
    if (rel.includes("apple-touch-icon")) out.push({ url: u, why: "app icon" });
    else if (rel.includes("icon") && /\.svg(\?|$)/i.test(u))
      out.push({ url: u, why: "site icon" });
  }
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    const rel = (attr(tag, "rel") ?? "").toLowerCase();
    const u = abs(attr(tag, "href"));
    if (u && /(^|\s)icon(\s|$)/.test(rel) && /\.png(\?|$)/i.test(u))
      out.push({ url: u, why: "site icon" });
  }
  return out;
}

const IMAGE_TYPES = ["image/svg+xml", "image/png", "image/jpeg", "image/webp"];

async function fetchLogo(
  candidates: LogoCandidate[],
): Promise<{ logo: string; logoSource: string } | null> {
  for (const c of candidates.slice(0, 5)) {
    try {
      const { type, body } = await get(
        c.url,
        MAX_LOGO_BYTES,
        "image/svg+xml,image/png,image/webp,image/*;q=0.8",
      );
      let mime = IMAGE_TYPES.find((t) => type.startsWith(t));
      if (
        !mime &&
        /\.svg(\?|$)/i.test(c.url) &&
        decode(body.slice(0, 400)).includes("<svg")
      )
        mime = "image/svg+xml";
      if (!mime) continue;
      const uri = `data:${mime};base64,${Buffer.from(body).toString("base64")}`;
      if (uri.length > LOGO_MAX_CHARS) continue;
      return { logo: uri, logoSource: c.why };
    } catch {
      // try the next one
    }
  }
  return null;
}

export interface SiteBrand {
  name: string;
  homeUrl: string;
  accent: string;
  background: string;
  text: string;
  font: string;
  logo: string;
  /** Where the logo came from, so the owner knows to swap in the official one if needed. */
  logoSource: string;
  /** Which fields were found. */
  found: string[];
}

/** Read what we can from a homepage. Throws SiteError with a message for the owner. */
export async function readSiteBrand(raw: string): Promise<SiteBrand> {
  let start: URL;
  try {
    start = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new SiteError("That isn't a web address.");
  }
  if (start.protocol === "http:") start.protocol = "https:";
  const page = await get(
    start.toString(),
    MAX_HTML,
    "text/html,application/xhtml+xml",
  );
  if (!page.type.includes("html"))
    throw new SiteError("That address isn't a web page.");
  const html = decode(page.body);
  const base = page.url;

  const titleTag = /<title[^>]*>([^<]{1,200})<\/title>/i.exec(html)?.[1];
  const siteName =
    metaContent(html, "og:site_name") ?? metaContent(html, "application-name");
  const name = decodeEntities(
    (siteName ?? titleTag?.split(/\s[|–—-]\s/)[0] ?? "").trim(),
  ).slice(0, 60);

  // Inline styles plus up to two same-site stylesheets.
  let css = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)]
    .map((m) => m[1])
    .join("\n");
  const sheets = [...html.matchAll(/<link\b[^>]*>/gi)]
    .map((m) => m[0])
    .filter((t) => /stylesheet/i.test(attr(t, "rel") ?? ""))
    .map((t) => attr(t, "href"))
    .filter((h): h is string => !!h);
  for (const href of sheets.slice(0, 3)) {
    try {
      const u = new URL(decodeEntities(href), base);
      if (u.hostname.includes("fonts.googleapis.com")) {
        css += `\n/* ${u.toString()} */`;
        continue;
      }
      css += "\n" + decode((await get(u.toString(), MAX_CSS, "text/css")).body);
    } catch {
      // a stylesheet we can't read just means fewer clues
    }
  }

  const theme =
    toHex(metaContent(html, "theme-color") ?? "") ??
    toHex(metaContent(html, "msapplication-tilecolor") ?? "");
  const accent =
    theme && saturation(theme) > 0.35 ? theme : (accentFromCss(css) ?? "");
  const background =
    bodyColour(css, "background-color") ?? bodyColour(css, "background") ?? "";
  const text = bodyColour(css, "color") ?? "";
  const font = fontFrom(`${html}\n${css}`);
  const logo = await fetchLogo(logoCandidates(html, base));

  const result: SiteBrand = {
    name,
    homeUrl: `${base.protocol}//${base.host}`,
    accent,
    background,
    text,
    font,
    logo: logo?.logo ?? "",
    logoSource: logo?.logoSource ?? "",
    found: [],
  };
  for (const k of [
    "name",
    "accent",
    "background",
    "text",
    "font",
    "logo",
  ] as const)
    if (result[k]) result.found.push(k);
  return result;
}
