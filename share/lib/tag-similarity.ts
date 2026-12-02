/**
 * Whether two tag names mean the same thing, so suggestions like "Feedback Request" and
 * "Feedback Requests", or "Game Features" and "Gameplay Features", become one.
 */

const STOP = new Set(["a", "an", "and", "the", "of", "with", "for", "to", "in", "on", "by", "about", "using"]);

/** Lower-case words with punctuation, stop words and plural endings removed. */
export function tagWords(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w && !STOP.has(w))
    .map((w) => (w.length > 3 && w.endsWith("ies") ? `${w.slice(0, -3)}y` : w))
    .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));
}

/** One word matches another when they're equal, or one starts the other and both are 4+ letters ("game", "gameplay"). */
function wordMatch(a: string, b: string): boolean {
  if (a === b) return true;
  return Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a));
}

/** Two names share at least two thirds of the longer one's words. */
export function similarTags(a: string, b: string): boolean {
  const x = tagWords(a);
  const y = tagWords(b);
  if (x.length === 0 || y.length === 0) return false;
  const used = new Set<number>();
  let matched = 0;
  for (const w of x) {
    const i = y.findIndex((v, j) => !used.has(j) && wordMatch(w, v));
    if (i >= 0) {
      used.add(i);
      matched++;
    }
  }
  return matched / Math.max(x.length, y.length) >= 0.66;
}
