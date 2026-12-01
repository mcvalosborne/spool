import { afterEach, describe, expect, it, vi } from "vitest";
import { allPosts, postHtml } from "@/lib/blog";
import { formatStars, getRepoInfo } from "@/lib/github";

afterEach(() => vi.unstubAllGlobals());

describe("GitHub button", () => {
  it("shows the star count for a public repository", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ html_url: "https://github.com/o/r", stargazers_count: 1234, private: false })));
    expect(await getRepoInfo()).toEqual({ url: "https://github.com/o/r", stars: 1234 });
    expect(formatStars(1234)).toBe("1.2k");
    expect(formatStars(999)).toBe("999");
    expect(formatStars(25_000)).toBe("25k");
  });

  it("hides while the repository is private or GitHub is down", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    expect(await getRepoInfo()).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await getRepoInfo()).toBeNull();
  });
});

describe("blog", () => {
  it("reads every post's front matter and renders it", () => {
    const posts = allPosts();
    expect(posts.length).toBeGreaterThan(0);
    for (const p of posts) {
      expect(p.title).not.toBe("");
      expect(p.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(postHtml(p)).toContain("<h2");
    }
  });
});
