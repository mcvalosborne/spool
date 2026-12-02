import { afterEach, describe, expect, it, vi } from "vitest";
import { supporterCount, supportersToShow } from "@/lib/supporters";

describe("supporters", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("hides the number below 10", () => {
    expect(supportersToShow(null)).toBeNull();
    expect(supportersToShow(9)).toBeNull();
    expect(supportersToShow(10)).toBe(10);
  });

  it("needs both the key and the link id", async () => {
    vi.stubEnv("STRIPE_READ_KEY", "rk_test");
    vi.stubEnv("STRIPE_TIP_LINK_ID", "");
    expect(await supporterCount()).toBeNull();
  });

  it("counts only paid sessions for Spool's link, across pages", async () => {
    vi.stubEnv("STRIPE_READ_KEY", "rk_test");
    vi.stubEnv("STRIPE_TIP_LINK_ID", "plink_spool");
    const urls: string[] = [];
    const page = (ids: number, more: boolean, unpaid = 0) => ({
      ok: true,
      json: async () => ({
        has_more: more,
        data: [
          ...Array.from({ length: ids }, (_, i) => ({
            id: `cs_${urls.length}_${i}`,
            payment_status: "paid",
          })),
          ...Array.from({ length: unpaid }, (_, i) => ({
            id: `cs_u${i}`,
            payment_status: "unpaid",
          })),
        ],
      }),
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        return urls.length === 1 ? page(8, true) : page(4, false, 3);
      }),
    );
    expect(await supporterCount()).toBe(12);
    expect(urls[0]).toContain("payment_link=plink_spool");
    expect(urls[1]).toContain("starting_after=cs_");
  });
});
