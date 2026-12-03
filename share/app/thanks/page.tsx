import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Thank you",
  robots: { index: false },
};

/**
 * Stripe sends people here after they chip in. "Stop the reminders" opens spool://supporter,
 * which tells the Mac app this person has chipped in, so the Chip in card stops showing.
 * No email or account is involved.
 */
export default function Thanks() {
  return (
    <main className="thanks">
      <div className="thanks-hero">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/landing/app-icon.png" alt="The Spool icon" width={120} height={120} />
        <span className="thanks-bubble">Cheers!</span>
      </div>

      <h1>Thank you.</h1>
      <p className="thanks-lead">
        Your tip went through. It helps keep Spool free for everyone, and it means a lot.
      </p>

      <div className="lp-tipcard thanks-receipt" aria-label="A joke receipt">
        <div className="lp-tipcard-head">TIP RECEIVED</div>
        <div className="lp-tipcard-row">
          <span>Kindness</span>
          <span>noted</span>
        </div>
        <div className="lp-tipcard-row">
          <span>Maker</span>
          <span>delighted</span>
        </div>
        <div className="lp-tipcard-row">
          <span>Watermarks</span>
          <span>still none</span>
        </div>
        <div className="lp-tipcard-row lp-tipcard-total">
          <span>Spool</span>
          <span>still free</span>
        </div>
      </div>

      <div className="thanks-stop">
        <a className="btn btn-primary" href="spool://supporter">
          Stop the tip reminders
        </a>
        <p className="muted">
          Opens Spool on this Mac and tells it you&apos;ve chipped in. Nothing is sent anywhere.
        </p>
      </div>

      <p className="muted thanks-small">
        Paid by mistake? Reply to your Stripe receipt and it&apos;ll be refunded.
      </p>
      <p className="thanks-back">
        <Link href="/">← Back to Spool</Link>
      </p>
    </main>
  );
}
