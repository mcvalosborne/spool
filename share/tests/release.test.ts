import { describe, expect, it } from "vitest";
import { dmgFileName, parseAppcastVersion } from "@/lib/release";

describe("release download name", () => {
  it("reads the version from appcast.xml", () => {
    const xml = `<item><sparkle:version>91</sparkle:version>
      <sparkle:shortVersionString>0.5.4</sparkle:shortVersionString></item>`;
    expect(parseAppcastVersion(xml)).toBe("0.5.4");
  });
  it("returns null for a feed without a version", () => {
    expect(parseAppcastVersion("<rss></rss>")).toBeNull();
    expect(parseAppcastVersion("<sparkle:shortVersionString>\"><script></sparkle:shortVersionString>")).toBeNull();
  });
  it("puts the version in the file name", () => {
    expect(dmgFileName("0.5.4")).toBe("Spool-0.5.4.dmg");
    expect(dmgFileName(null)).toBe("Spool.dmg");
  });
});
