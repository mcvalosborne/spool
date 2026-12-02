/** The public repository the landing page links to. Forks can point it at their own with GITHUB_REPO. */
export const GITHUB_REPO = (process.env.GITHUB_REPO ?? "mcvalosborne/spool").trim();

/** Show the star count only from this many stars. Below it the button says "GitHub" with no number. */
export const MIN_STARS_SHOWN = 25;

export interface RepoInfo {
  url: string;
  stars: number;
}

/**
 * Star count for the header button, cached for an hour. Returns null while the
 * repository is private or GitHub can't be reached, so the button stays hidden.
 */
export async function getRepoInfo(): Promise<RepoInfo | null> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(GITHUB_REPO)) return null;
  try {
    const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}`, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "spool-share" },
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { html_url?: string; stargazers_count?: number; private?: boolean };
    if (data.private || typeof data.stargazers_count !== "number" || !data.html_url) return null;
    return { url: data.html_url, stars: data.stargazers_count };
  } catch {
    return null;
  }
}

/** The count to show, or null while it's below MIN_STARS_SHOWN and would make the project look quiet. */
export function starsToShow(stars: number): number | null {
  return stars >= MIN_STARS_SHOWN ? stars : null;
}

/** 1234 → "1.2k". */
export function formatStars(n: number): string {
  if (n < 1000) return String(n);
  return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, "")}k`;
}
