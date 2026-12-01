import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as fromSite } from "@/app/api/owner/brand/from-site/route";
import { accentFromCss, isPrivateAddress, net, readSiteBrand, saturation, SiteError } from "@/lib/site-brand";
import { ownerCookie } from "@/lib/session";
import { ctx, req } from "./helpers";

const owner = () => ownerCookie().split(";")[0]!;
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>';

function site(pages: Record<string, { status?: number; type?: string; body?: string; location?: string }>) {
  vi.spyOn(net, "check").mockResolvedValue();
  vi.spyOn(net, "fetch").mockImplementation(async (url: string) => {
    const p = pages[url];
    if (!p) return new Response("nope", { status: 404 });
    const headers: Record<string, string> = { "content-type": p.type ?? "text/html; charset=utf-8" };
    if (p.location) headers.location = p.location;
    return new Response(p.body ?? "", { status: p.status ?? 200, headers });
  });
}

afterEach(() => vi.restoreAllMocks());

describe("reading a brand from a website", () => {
  it("knows which addresses are private", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.0.5", "172.20.0.1", "169.254.169.254", "100.100.1.1", "::1", "fd00::1", "::ffff:10.0.0.1", "0.0.0.0"]) {
      expect(isPrivateAddress(ip)).toBe(true);
    }
    for (const ip of ["8.8.8.8", "104.18.0.1", "2606:4700::1111"]) expect(isPrivateAddress(ip)).toBe(false);
  });

  it("picks the colourful colour, ignoring greys", () => {
    expect(saturation("#777777")).toBe(0);
    expect(saturation("#ffffff")).toBe(0);
    expect(saturation("#fa26a0")).toBeGreaterThan(0.8);
    expect(accentFromCss("a{color:#333}b{color:#1db954}c{color:#1db954}d{color:#eeeeee}")).toBe("#1db954");
    expect(accentFromCss(":root{--brand-primary:#5b4cf0} a{color:#ff0000}")).toBe("#5b4cf0");
  });

  it("fills name, colours, font and logo from the page", async () => {
    site({
      "https://acme.test/": {
        body: `<html><head><title>Acme | Rockets</title><meta property="og:site_name" content="Acme &amp; Co">
          <meta name="theme-color" content="#E4572E">
          <link rel="stylesheet" href="/site.css">
          <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400" rel="stylesheet">
          </head><body><header><img class="site-logo" src="/logo.svg" alt="Acme"></header></body></html>`,
      },
      "https://acme.test/site.css": { type: "text/css", body: "body{background-color:#fffdf8;color:#1a1a1a}" },
      "https://acme.test/logo.svg": { type: "image/svg+xml", body: SVG },
    });
    const b = await readSiteBrand("acme.test");
    expect(b).toMatchObject({
      name: "Acme & Co",
      homeUrl: "https://acme.test",
      accent: "#e4572e",
      background: "#fffdf8",
      text: "#1a1a1a",
      font: "Plus Jakarta Sans",
      logoSource: "logo image on the page",
    });
    expect(b.logo.startsWith("data:image/svg+xml;base64,")).toBe(true);
    expect(b.found).toEqual(["name", "accent", "background", "text", "font", "logo"]);
  });

  it("follows a redirect and checks every hop", async () => {
    site({
      "https://old.test/": { status: 301, location: "https://new.test/" },
      "https://new.test/": { body: "<title>New</title>" },
    });
    const b = await readSiteBrand("https://old.test/");
    expect(b.name).toBe("New");
    expect(net.check).toHaveBeenCalledTimes(2);
  });

  it("refuses private addresses and non-pages", async () => {
    await expect(readSiteBrand("https://127.0.0.1/")).rejects.toBeInstanceOf(SiteError);
    await expect(readSiteBrand("https://[::1]/")).rejects.toBeInstanceOf(SiteError);
    await expect(readSiteBrand("https://acme.test:8443/")).rejects.toBeInstanceOf(SiteError);
    site({ "https://img.test/": { type: "image/png", body: "x" } });
    await expect(readSiteBrand("https://img.test/")).rejects.toThrow("isn't a web page");
  });

  it("is owner-only and explains failures", async () => {
    expect((await fromSite(req("POST", "/api/owner/brand/from-site", { json: { url: "acme.test" } }), ctx({}))).status).toBe(401);
    const res = await fromSite(req("POST", "/api/owner/brand/from-site", { cookie: owner(), json: { url: "https://10.0.0.1/" } }), ctx({}));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toContain("isn't allowed");
  });
});
