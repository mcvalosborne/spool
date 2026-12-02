import { describe, expect, it } from "vitest";
import { GET as llms } from "@/app/llms.txt/route";
import robots from "@/app/robots";
import { COMPARE, COMPARISONS, FAQ, llmsTxt } from "@/lib/marketing";

describe("agent-readable pages", () => {
  it("llms.txt describes Spool with prices, comparisons and docs", async () => {
    const res = await llms();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/plain");
    const text = await res.text();
    expect(text.startsWith("# Spool")).toBe(true);
    expect(text).toContain("/download");
    expect(text).toContain("docs/self-hosting.md");
    for (const c of COMPARISONS) expect(text).toContain(`/vs/${c.slug}`);
    for (const f of FAQ) expect(text).toContain(f.q);
  });

  it("puts each app's price in llms.txt", () => {
    const text = llmsTxt("https://example.com", "https://github.com/x/y");
    for (const row of COMPARE) expect(text).toContain(String(row.cells[3]));
  });

  it("lets crawlers read llms.txt and the comparison pages, not the dashboard", () => {
    const rules = robots().rules;
    const rule = Array.isArray(rules) ? rules[0]! : rules;
    expect(rule.allow).toEqual(expect.arrayContaining(["/llms.txt", "/vs/", "/blog"]));
    expect(rule.disallow).toBe("/");
  });
});
