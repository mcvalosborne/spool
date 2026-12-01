import Link from "next/link";
import { BrandMark, BrandStyle } from "@/components/brand";
import type { Brand } from "@/lib/brand";

/** The root page of a white-labelled site: the brand's own front door instead of the Spool landing page. */
export function BrandHome({ b, owner, ownerName }: { b: Brand; owner: boolean; ownerName: string }) {
  const who = b.name || ownerName;
  const host = b.homeUrl ? new URL(b.homeUrl).host.replace(/^www\./, "") : "";
  return (
    <>
      <BrandStyle b={b} />
      <main className="brand-home">
        <div className="brand-home-inner">
          <BrandMark b={b} className="brand-home-logo" />
          <h1>{who ? `Videos from ${who}` : "Shared videos"}</h1>
          <p className="muted">
            {ownerName && b.name && ownerName !== b.name ? `Recordings shared by ${ownerName}. ` : ""}
            Every video here has its own private link. If someone sent you one, open it to watch.
          </p>
          <div className="row">
            {host && (
              <a className="btn btn-primary" href={b.homeUrl} rel="noopener">
                Visit {host}
              </a>
            )}
            {owner && (
              <Link className="btn" href="/dashboard">
                Dashboard
              </Link>
            )}
          </div>
        </div>
        {!owner && (
          <Link className="brand-home-signin small muted" href="/login">
            Sign in
          </Link>
        )}
      </main>
    </>
  );
}
