import Link from "next/link";
import { SpoolMark } from "@/components/icons";
import { LogoutButton } from "@/components/owner-controls";

const LINKS = [
  ["library", "/dashboard", "Library"],
  ["tags", "/dashboard/tags", "Tags"],
  ["settings", "/dashboard/settings", "Settings"],
] as const;

/** Top bar for the owner's pages. */
export function OwnerNav({ current }: { current: "library" | "tags" | "settings" }) {
  return (
    <header className="topbar owner-nav">
      <Link href="/dashboard" className="wordmark">
        <SpoolMark size={18} />
        Spool
      </Link>
      <nav className="owner-links" aria-label="Dashboard">
        {LINKS.map(([key, href, label]) => (
          <Link key={key} href={href} className={key === current ? "on" : undefined} aria-current={key === current ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      <LogoutButton />
    </header>
  );
}
