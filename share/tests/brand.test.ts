import { describe, expect, it } from "vitest";
import { GET as apiGet, PATCH as apiPatch } from "@/app/api/v1/brand/route";
import { GET as ownerGet, POST as ownerPost } from "@/app/api/owner/brand/route";
import { brandCss, BRAND_DEFAULT, saveBrand } from "@/lib/brand";
import { ownerCookie } from "@/lib/session";
import { ctx, req, TOKEN } from "./helpers";

const owner = () => ownerCookie().split(";")[0]!;
const SVG = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString("base64")}`;

describe("brand settings", () => {
  it("needs the API token or the owner cookie", async () => {
    expect((await apiGet(req("GET", "/api/v1/brand"), ctx({}))).status).toBe(401);
    expect((await apiPatch(req("PATCH", "/api/v1/brand", { json: { name: "X" } }), ctx({}))).status).toBe(401);
    const signedOut = req("GET", "/api/owner/brand", { headers: { "sec-fetch-site": "same-origin" } });
    expect((await ownerGet(signedOut, ctx({}))).status).toBe(401);
    expect((await ownerPost(req("POST", "/api/owner/brand", { json: { name: "X" } }), ctx({}))).status).toBe(401);
  });

  it("refuses a cross-origin dashboard save", async () => {
    const res = await ownerPost(
      req("POST", "/api/owner/brand", { cookie: owner(), origin: "https://evil.example", json: { name: "X" } }),
      ctx({}),
    );
    expect(res.status).toBe(403);
  });

  it("merges a partial update and leaves other fields alone", async () => {
    await saveBrand(BRAND_DEFAULT);
    const first = await apiPatch(
      req("PATCH", "/api/v1/brand", { bearer: TOKEN(), json: { name: "Acme", accent: "#5B4CF0", logo: SVG, confirmRights: true } }),
      ctx({}),
    );
    expect(first.status).toBe(200);
    const second = await ownerPost(
      req("POST", "/api/owner/brand", { cookie: owner(), json: { homeUrl: "https://example.com" } }),
      ctx({}),
    );
    expect(await second.json()).toEqual({
      ...BRAND_DEFAULT,
      rightsConfirmedAt: expect.any(String),
      name: "Acme",
      accent: "#5B4CF0",
      logo: SVG,
      homeUrl: "https://example.com",
    });
    const cleared = await apiPatch(req("PATCH", "/api/v1/brand", { bearer: TOKEN(), json: { accent: "" } }), ctx({}));
    expect(await cleared.json()).toMatchObject({ name: "Acme", accent: "" });
  });

  it("needs the owner to confirm rights before a brand is saved", async () => {
    await saveBrand(BRAND_DEFAULT);
    const res = await apiPatch(req("PATCH", "/api/v1/brand", { bearer: TOKEN(), json: { name: "Someone Else" } }), ctx({}));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("rights_unconfirmed");
    const ok = await apiPatch(
      req("PATCH", "/api/v1/brand", { bearer: TOKEN(), json: { name: "Mine", confirmRights: true } }),
      ctx({}),
    );
    expect(((await ok.json()) as { rightsConfirmedAt: string }).rightsConfirmedAt).toMatch(/^\d{4}-/);
    // Once confirmed, later changes don't ask again; clearing everything never needs it.
    expect((await apiPatch(req("PATCH", "/api/v1/brand", { bearer: TOKEN(), json: { accent: "#112233" } }), ctx({}))).status).toBe(200);
    await saveBrand(BRAND_DEFAULT);
  });

  it.each([
    ["a colour that isn't hex", { accent: "red" }],
    ["CSS smuggled into a colour", { background: "#000000;}body{display:none" }],
    ["a logo that isn't a data URI", { logo: "https://evil.example/logo.png" }],
    ["an HTML data URI", { logo: "data:text/html;base64,PHNjcmlwdD4=" }],
    ["a non-https home page", { homeUrl: "javascript:alert(1)" }],
    ["a font that isn't on the list", { font: "Comic Sans" }],
    ["an unknown field", { favicon: "x" }],
    ["a redirect flag that isn't a boolean", { redirectRoot: "yes" }],
  ])("rejects %s", async (_label, json) => {
    const res = await apiPatch(req("PATCH", "/api/v1/brand", { bearer: TOKEN(), json }), ctx({}));
    expect(res.status).toBe(400);
  });

  it("turns colours into CSS variables, with readable button text and light mode", () => {
    expect(brandCss(BRAND_DEFAULT)).toBe("");
    const light = brandCss({ ...BRAND_DEFAULT, accent: "#FFE14D", background: "#FFFFFF", text: "#111111" });
    expect(light).toContain("--accent:#FFE14D");
    expect(light).toContain("--on-accent:#111111");
    expect(light).toContain("color-scheme:light");
    expect(light).toContain("--panel:color-mix");
    expect(brandCss({ ...BRAND_DEFAULT, font: "Manrope" }, "'Manrope'")).toBe(
      ":root{--font-ui:'Manrope';--font-head:'Manrope'}",
    );
    const dark = brandCss({ ...BRAND_DEFAULT, accent: "#3B2FC9" });
    expect(dark).toBe(":root{--accent:#3B2FC9;--on-accent:#ffffff}");
  });
});
