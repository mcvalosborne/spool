import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Thanks for chipping in",
  robots: { index: false },
};

/**
 * Stripe sends people here after they chip in. "Open Spool" tells the Mac app it has a
 * supporter (spool://supporter), so the Chip in card stops showing. No email or account needed.
 */
export default function Thanks() {
  return (
    <main className="center">
      <div className="panel card">
        <h1>Thank you</h1>
        <p className="muted">
          Your tip keeps Spool free and the updates coming. Stripe has emailed you a receipt.
        </p>
        <p>
          <a className="btn btn-primary" href="spool://supporter">
            Open Spool
          </a>
        </p>
        <p className="muted">
          This tells the Mac app you&apos;ve chipped in, so it stops asking.
        </p>
      </div>
    </main>
  );
}
