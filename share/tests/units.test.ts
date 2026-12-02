import { describe, expect, it } from "vitest";
import { bucketCount, bucketSeconds, completion, coveredBuckets, mergeRanges, totalWatched } from "@/lib/analytics";
import { hashPassword, safeEqual, verifyPassword } from "@/lib/crypto";
import { assertStartupEnv, secretProblems } from "@/lib/env";
import { isVideoId, randomId } from "@/lib/ids";
import { parseRange } from "@/lib/range";
import { createOwnerToken, createViewerToken, isOwnerToken, parseCookies, readViewerToken } from "@/lib/session";
import { parseUserAgent } from "@/lib/ua";

describe("id generator", () => {
  it("makes 22-char base62 ids", () => {
    for (let i = 0; i < 200; i++) {
      const id = randomId();
      expect(id).toMatch(/^[0-9A-Za-z]{22}$/);
      expect(isVideoId(id)).toBe(true);
    }
  });

  it("does not repeat and uses the whole alphabet evenly", () => {
    const seen = new Set<string>();
    const counts = new Map<string, number>();
    const total = 4000;
    for (let i = 0; i < total; i++) {
      const id = randomId();
      seen.add(id);
      for (const ch of id) counts.set(ch, (counts.get(ch) ?? 0) + 1);
    }
    expect(seen.size).toBe(total);
    expect(counts.size).toBe(62);
    const expected = (total * 22) / 62;
    for (const n of counts.values()) {
      expect(n).toBeGreaterThan(expected * 0.8);
      expect(n).toBeLessThan(expected * 1.2);
    }
  });

  it("rejects anything that is not an id", () => {
    for (const bad of ["", "short", "a".repeat(21), "a".repeat(23), "../../etc/passwd0000000", "aaaaaaaaaaaaaaaaaaaaa-", 42, null]) {
      expect(isVideoId(bad)).toBe(false);
    }
  });
});

describe("parseRange", () => {
  it("handles the forms browsers send", () => {
    expect(parseRange("bytes=0-99", 1000)).toEqual({ start: 0, end: 99 });
    expect(parseRange("bytes=500-", 1000)).toEqual({ start: 500, end: 999 });
    expect(parseRange("bytes=0-", 1000)).toEqual({ start: 0, end: 999 });
    expect(parseRange("bytes=0-0", 1000)).toEqual({ start: 0, end: 0 });
    expect(parseRange("bytes=900-5000", 1000)).toEqual({ start: 900, end: 999 });
  });

  it("handles suffix ranges", () => {
    expect(parseRange("bytes=-100", 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange("bytes=-5000", 1000)).toEqual({ start: 0, end: 999 });
    expect(parseRange("bytes=-0", 1000)).toBe("unsatisfiable");
  });

  it("flags ranges past the end", () => {
    expect(parseRange("bytes=1000-", 1000)).toBe("unsatisfiable");
    expect(parseRange("bytes=5000-6000", 1000)).toBe("unsatisfiable");
    expect(parseRange("bytes=0-10", 0)).toBe("unsatisfiable");
  });

  it("ignores missing, malformed and multi-range headers", () => {
    expect(parseRange(null, 1000)).toBeNull();
    expect(parseRange("", 1000)).toBeNull();
    expect(parseRange("bytes=-", 1000)).toBeNull();
    expect(parseRange("items=0-5", 1000)).toBeNull();
    expect(parseRange("bytes=0-10,20-30", 1000)).toBeNull();
    expect(parseRange("bytes=50-10", 1000)).toBeNull();
  });
});

describe("watched ranges", () => {
  it("merges overlapping and touching ranges", () => {
    expect(mergeRanges([[10, 20], [0, 5], [15, 30], [30, 40]], 100)).toEqual([[0, 5], [10, 40]]);
    expect(mergeRanges([[0, 10], [0, 10], [2, 4]], 100)).toEqual([[0, 10]]);
  });

  it("clamps to the duration and drops junk", () => {
    expect(mergeRanges([[90, 500], [-5, 2], [50, 50], [70, 60], [Number.NaN, 4]], 100)).toEqual([[0, 2], [90, 100]]);
    expect(mergeRanges([[200, 300]], 100)).toEqual([]);
  });

  it("counts unique seconds once", () => {
    const merged = mergeRanges([[0, 30], [20, 50], [0, 10]], 100);
    expect(totalWatched(merged)).toBe(50);
    expect(completion([[0, 30], [20, 50], [0, 10]], 100)).toBeCloseTo(0.5, 6);
  });

  it("caps completion at 100% however much is replayed", () => {
    expect(completion([[0, 100], [0, 100], [50, 400]], 100)).toBe(1);
    expect(completion([], 100)).toBe(0);
    expect(completion([[0, 3]], 6)).toBeCloseTo(0.5, 6);
  });
});

describe("retention buckets", () => {
  it("uses about 100 buckets and never under one second", () => {
    expect(bucketSeconds(1000)).toBe(10);
    expect(bucketCount(1000)).toBe(100);
    expect(bucketSeconds(6)).toBe(1);
    expect(bucketCount(6)).toBe(6);
    expect(bucketCount(6.4)).toBe(7);
    expect(bucketSeconds(250)).toBe(2.5);
    expect(bucketCount(250)).toBe(100);
  });

  it("marks a bucket only when at least half of it was watched", () => {
    expect([...coveredBuckets([[0, 3]], 6)].sort()).toEqual([0, 1, 2]);
    expect([...coveredBuckets([[0, 2.4]], 6)].sort()).toEqual([0, 1]);
    expect([...coveredBuckets([[0, 2.5]], 6)].sort()).toEqual([0, 1, 2]);
    expect([...coveredBuckets([[0.2, 0.4], [0.5, 0.9]], 6)]).toEqual([0]);
    expect(coveredBuckets([[0, 6]], 6).size).toBe(6);
    expect(coveredBuckets([[0, 1000]], 1000).size).toBe(100);
    expect([...coveredBuckets([[95, 100]], 1000)]).toEqual([9]);
  });
});

describe("passwords", () => {
  it("hashes with scrypt and a fresh salt each time", async () => {
    const a = await hashPassword("correct horse");
    const b = await hashPassword("correct horse");
    expect(a).toMatch(/^scrypt\$16384\$8\$1\$[\w-]{22}\$[\w-]{43}$/);
    expect(a).not.toBe(b);
    expect(await verifyPassword("correct horse", a)).toBe(true);
    expect(await verifyPassword("correct horsf", a)).toBe(false);
    expect(await verifyPassword("x", "not-a-hash")).toBe(false);
  });

  it("compares strings without short-circuiting on length", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});

describe("signed cookies", () => {
  const id = "A".repeat(22);

  it("accepts its own owner token and rejects tampering", () => {
    const token = createOwnerToken();
    expect(isOwnerToken(token)).toBe(true);
    expect(isOwnerToken(token.slice(0, -2) + "xx")).toBe(false);
    expect(isOwnerToken("")).toBe(false);
    expect(isOwnerToken(undefined)).toBe(false);
    const [body, sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ k: "o", exp: 9999999999, tag: "x" })).toString("base64url");
    expect(isOwnerToken(`${forged}.${sig}`)).toBe(false);
    expect(body).toBeTruthy();
  });

  it("scopes a viewer token to one video and one password", () => {
    const token = createViewerToken(id, "hash-1", "a@b.co");
    expect(readViewerToken(token, id, "hash-1")).toEqual({ email: "a@b.co", emailVerified: false });
    expect(readViewerToken(token, "B".repeat(22), "hash-1")).toBeNull();
    expect(readViewerToken(token, id, "hash-2")).toBeNull();
    expect(readViewerToken(token, id, null)).toBeNull();
    expect(isOwnerToken(token)).toBe(false);
  });

  it("parses cookie headers", () => {
    expect(parseCookies("a=1; b=hello%20there; c")).toEqual({ a: "1", b: "hello there" });
    expect(parseCookies(null)).toEqual({});
  });
});

describe("startup config check", () => {
  const good = { SPOOL_API_TOKEN: "x".repeat(16), OWNER_PASSWORD: "y".repeat(16), SESSION_SECRET: "z".repeat(16) };

  it("refuses to start in production with missing or short secrets", () => {
    expect(() => assertStartupEnv({ NODE_ENV: "production" })).toThrow(/SPOOL_API_TOKEN, OWNER_PASSWORD, SESSION_SECRET/);
    expect(() => assertStartupEnv({ ...good, NODE_ENV: "production", SESSION_SECRET: "short" })).toThrow(/SESSION_SECRET/);
    expect(() => assertStartupEnv({ ...good, NODE_ENV: "production" })).not.toThrow();
  });

  it("lists exactly the weak ones", () => {
    expect(secretProblems({ ...good, NODE_ENV: "test", OWNER_PASSWORD: "123456789012345" })).toEqual(["OWNER_PASSWORD"]);
    expect(secretProblems({ ...good, NODE_ENV: "test" })).toEqual([]);
  });
});

describe("user agent", () => {
  it("reads the common cases", () => {
    expect(
      parseUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"),
    ).toEqual({ device: "Phone", browser: "Safari", os: "iOS" });
    expect(
      parseUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"),
    ).toEqual({ device: "Desktop", browser: "Chrome", os: "macOS" });
    expect(
      parseUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0"),
    ).toEqual({ device: "Desktop", browser: "Edge", os: "Windows" });
    expect(parseUserAgent("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36")).toEqual({
      device: "Phone",
      browser: "Chrome",
      os: "Android",
    });
    expect(parseUserAgent(null)).toEqual({ device: "Unknown", browser: "Unknown", os: "Unknown" });
    expect(parseUserAgent("curl/8.7.1").device).toBe("Bot");
  });
});

describe("showsCodeOnPage", () => {
  it("is only true on a local dev server that prints codes", async () => {
    const { showsCodeOnPage } = await import("@/lib/email");
    const env = (e: Record<string, string>) => e as unknown as NodeJS.ProcessEnv;
    expect(showsCodeOnPage(env({ NODE_ENV: "development" }))).toBe(true);
    expect(showsCodeOnPage(env({ NODE_ENV: "development", RESEND_API_KEY: "re_x" }))).toBe(false);
    expect(showsCodeOnPage(env({ NODE_ENV: "production", EMAIL_VERIFY: "console" }))).toBe(false);
    expect(showsCodeOnPage(env({ NODE_ENV: "test", EMAIL_VERIFY: "console" }))).toBe(false);
  });
});

import { queryTerms } from "@/lib/search";

describe("transcript search terms", () => {
  it("drops filler words and stems the rest", () => {
    expect(queryTerms("What is the pricing for teams?")).toEqual(["pric", "team"]);
    expect(queryTerms("the a of")).toEqual([]);
    expect(queryTerms("Claude's rollout")).toEqual(["clau", "roll"]);
  });
});

import { chapterRows, tagRows, watchingAt } from "@/lib/segments";

describe("viewing by chapter and tag", () => {
  // 10 buckets of 10 s, 4 sessions: everyone watches 0-50 s, half stay to the end.
  const r = { bucketSec: 10, buckets: [4, 4, 4, 4, 4, 2, 2, 2, 2, 2], sessions: 4 };
  it("works out reached and left per chapter", () => {
    const rows = chapterRows(r, 100, [[0, "Intro"], [40, "Pricing"], [70, "Wrap"]], [45, 46, 90]);
    expect(rows.map((x) => [x.title, x.reached, x.left, x.comments])).toEqual([
      ["Intro", 1, 0, 0],
      ["Pricing", 1, 0.5, 2],
      ["Wrap", 0.5, 0, 1],
    ]);
    expect(chapterRows(r, 100, [[0, "Only"]], [])).toEqual([]);
    expect(watchingAt({ ...r, sessions: 0 }, 5)).toBeNull();
  });
  it("averages who is watching during each tag's accepted moments", () => {
    const rows = tagRows(r, [
      { tagId: "a", startSec: 0, endSec: 20, status: "accepted" },
      { tagId: "a", startSec: 60, endSec: 80, status: "accepted" },
      { tagId: "b", startSec: 0, endSec: 10, status: "suggested" },
    ]);
    expect(rows).toEqual([{ tagId: "a", moments: 2, watching: 0.75 }]);
  });
});

describe("GitHub star count", () => {
  it("shows the number only from 25 stars", async () => {
    const { starsToShow, MIN_STARS_SHOWN } = await import("@/lib/github");
    expect(MIN_STARS_SHOWN).toBe(25);
    expect(starsToShow(0)).toBeNull();
    expect(starsToShow(24)).toBeNull();
    expect(starsToShow(25)).toBe(25);
    expect(starsToShow(1200)).toBe(1200);
  });
});
