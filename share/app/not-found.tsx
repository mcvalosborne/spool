import type { Metadata } from "next";

export const metadata: Metadata = { title: "Link not available" };

/** One page for every dead end: unknown, revoked and expired links all land here. */
export default function NotFound() {
  return (
    <main className="center">
      <div className="panel card">
        <h1>This link is not available</h1>
        <p className="muted">It may have been removed, or the address may be wrong. Ask whoever sent it for a new link.</p>
      </div>
    </main>
  );
}
