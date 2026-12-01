import Link from "next/link";
import { DownloadIcon, GitHubMark, SpoolMark, StarIcon } from "@/components/icons";
import { publishedPosts } from "@/lib/blog";
import { formatStars, getRepoInfo } from "@/lib/github";

export function DownloadButton({ size = "lg" }: { size?: "lg" | "sm" }) {
  return (
    <a className={`btn btn-primary lp-download lp-download-${size}`} href="/download">
      <DownloadIcon size={size === "lg" ? 18 : 15} />
      Download for Mac
    </a>
  );
}

/** Star count links to the repository. Hidden until the repository is public. */
async function GitHubButton() {
  const repo = await getRepoInfo();
  if (!repo) return null;
  return (
    <a
      className="lp-github"
      href={repo.url}
      aria-label={`Spool on GitHub, ${repo.stars} ${repo.stars === 1 ? "star" : "stars"}`}
    >
      <GitHubMark size={16} />
      <span className="lp-github-label">Star</span>
      <span className="lp-github-count">
        <StarIcon size={12} />
        {formatStars(repo.stars)}
      </span>
    </a>
  );
}

/**
 * The landing page and blog header. `home` is true on the landing page, where
 * section links scroll in place; elsewhere they go back to it.
 */
export async function SiteHeader({ home, account }: { home: boolean; account?: { href: string; label: string } }) {
  const at = (id: string) => (home ? `#${id}` : `/#${id}`);
  const blog = publishedPosts().length > 0;
  return (
    <header className="lp-nav">
      <Link className="wordmark" href="/" style={{ textDecoration: "none", color: "inherit" }}>
        <SpoolMark size={18} />
        Spool
      </Link>
      <nav className="lp-links" aria-label="Sections">
        <a href={at("tour")}>Tour</a>
        <a href={at("style")}>Style</a>
        <a href={at("edit")}>Editing</a>
        <a href={at("share")}>Sharing</a>
        {blog && <Link href="/blog">Blog</Link>}
      </nav>
      <div className="lp-nav-right">
        <GitHubButton />
        {account && (
          <Link className="lp-signin" href={account.href}>
            {account.label}
          </Link>
        )}
        <DownloadButton size="sm" />
      </div>
    </header>
  );
}
