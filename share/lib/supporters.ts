/**
 * "Chipped in by N people so far" for the landing page. Counts paid Stripe Checkout sessions
 * for Spool's tip link only, so a Stripe account shared with other apps still gives Spool's own count.
 *
 *   STRIPE_READ_KEY      restricted key with Checkout Sessions: Read
 *   STRIPE_TIP_LINK_ID   the payment link's id (plink_…), from the Stripe dashboard
 *
 * Without both, or below MIN_SUPPORTERS, it returns null and the page shows no number.
 * Cached for an hour.
 */
export const MIN_SUPPORTERS = 10;

export function supportersToShow(n: number | null): number | null {
  return n !== null && n >= MIN_SUPPORTERS ? n : null;
}

export async function supporterCount(): Promise<number | null> {
  const key = process.env.STRIPE_READ_KEY;
  const link = process.env.STRIPE_TIP_LINK_ID;
  if (!key || !link) return null;
  try {
    let n = 0;
    let after: string | null = null;
    for (let page = 0; page < 50; page++) {
      const q = new URLSearchParams({
        status: "complete",
        payment_link: link,
        limit: "100",
      });
      if (after) q.set("starting_after", after);
      const r = await fetch(
        `https://api.stripe.com/v1/checkout/sessions?${q}`,
        {
          headers: { Authorization: `Bearer ${key}` },
          next: { revalidate: 3600 },
        },
      );
      if (!r.ok) return null;
      const j = (await r.json()) as {
        data: { id: string; payment_status: string }[];
        has_more: boolean;
      };
      n += j.data.filter((s) => s.payment_status === "paid").length;
      if (!j.has_more || j.data.length === 0) break;
      after = j.data[j.data.length - 1]!.id;
    }
    return supportersToShow(n);
  } catch {
    return null;
  }
}
