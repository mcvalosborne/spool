import { query, toIso } from "./db";
import { randomId } from "./ids";
import { similarTags } from "./tag-similarity";
import { listTags } from "./tags";

/** Tags proposed by an AI from transcripts. The owner adds them to their tags or dismisses them. */

export interface Proposal {
  id: string;
  name: string;
  description: string;
  videos: string[];
  source: "ai" | "mac";
  createdAt: string;
}

const oneLine = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();

function cleanName(raw: string): string {
  const n = oneLine(raw).replace(/^[#*\-•"']+|["'.:]+$/g, "").trim();
  return n.slice(0, 40);
}

export function isProposalId(v: unknown): v is string {
  return typeof v === "string" && /^[0-9A-Za-z]{12}$/.test(v);
}

interface ProposalRow {
  id: string;
  name: string;
  videos: string[];
  dismissed: boolean;
}

const parseVideos = (v: unknown): string[] => (Array.isArray(v) ? (v as string[]) : JSON.parse(String(v ?? "[]")));

async function allProposals(): Promise<ProposalRow[]> {
  const rows = await query<Record<string, unknown>>(`select id, name, videos, dismissed from tag_proposals order by created_at`);
  return rows.map((r) => ({ id: String(r.id), name: String(r.name), videos: parseVideos(r.videos), dismissed: r.dismissed === true }));
}

async function setVideos(id: string, videos: string[]): Promise<void> {
  await query(`update tag_proposals set videos = $2::text::jsonb where id = $1`, [id, JSON.stringify([...new Set(videos)].slice(0, 200))]);
}

/**
 * Record proposed tags for a video. A name that's already a tag, or close to one, is ignored. One
 * close to a pending suggestion joins it (its videos are added); one close to a dismissed
 * suggestion stays dismissed.
 */
export async function addProposals(
  videoId: string | null,
  items: Array<{ name: string; description?: string; videos?: string[] }>,
  source: "ai" | "mac",
): Promise<number> {
  const tags = (await listTags()).map((t) => t.name);
  const existing = await allProposals();
  let added = 0;
  for (const item of items.slice(0, 10)) {
    const name = cleanName(item.name);
    if (name.length < 2 || name.split(" ").length > 5) continue;
    if (tags.some((t) => similarTags(t, name))) continue;
    const videos = [...new Set([...(item.videos ?? []), ...(videoId ? [videoId] : [])])].slice(0, 200);
    const match = existing.find((p) => similarTags(p.name, name));
    if (match) {
      if (!match.dismissed) {
        match.videos = [...new Set([...match.videos, ...videos])];
        await setVideos(match.id, match.videos);
      }
      continue;
    }
    const description = oneLine(item.description ?? "").slice(0, 300);
    const id = randomId(12);
    const rows = await query<{ id: string; inserted: boolean }>(
      `insert into tag_proposals (id, name, description, videos, source)
       values ($1, $2, $3, $4::text::jsonb, $5)
       on conflict (lower(name)) do nothing
       returning id, true as inserted`,
      [id, name, description, JSON.stringify(videos), source],
    );
    if (rows[0]) {
      added++;
      existing.push({ id, name, videos, dismissed: false });
    }
  }
  return added;
}

/**
 * Fold together pending suggestions that mean the same thing (kept from before suggestions were
 * checked for this), and drop any that now match a tag. The one in the most videos stays.
 */
export async function tidyProposals(): Promise<void> {
  const tags = (await listTags()).map((t) => t.name);
  const pending = (await allProposals()).filter((p) => !p.dismissed);
  const gone = new Set<string>();
  for (const p of pending) {
    if (gone.has(p.id)) continue;
    if (tags.some((t) => similarTags(t, p.name))) {
      gone.add(p.id);
      continue;
    }
    const group = pending.filter((q) => q.id !== p.id && !gone.has(q.id) && similarTags(p.name, q.name));
    if (group.length === 0) continue;
    const all = [p, ...group];
    const keep = all.reduce((best, q) => (q.videos.length > best.videos.length ? q : best), all[0]!);
    await setVideos(keep.id, all.flatMap((q) => q.videos));
    for (const q of all) if (q.id !== keep.id) gone.add(q.id);
  }
  if (gone.size) await query(`delete from tag_proposals where id = any($1::text[])`, [[...gone]]);
}

/** Names of pending suggestions, so an AI run doesn't suggest them again in other words. */
export async function pendingProposalNames(): Promise<string[]> {
  return (await allProposals()).filter((p) => !p.dismissed).map((p) => p.name);
}

export async function listProposals(): Promise<Proposal[]> {
  await tidyProposals();
  const rows = await query<Record<string, unknown>>(
    `select * from tag_proposals where not dismissed order by jsonb_array_length(videos) desc, created_at desc limit 30`,
  );
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    description: String(r.description ?? ""),
    videos: Array.isArray(r.videos) ? (r.videos as string[]) : JSON.parse(String(r.videos ?? "[]")),
    source: r.source === "mac" ? "mac" : "ai",
    createdAt: toIso(r.created_at)!,
  }));
}

export async function getProposal(id: string): Promise<Proposal | null> {
  return (await listProposals()).find((p) => p.id === id) ?? null;
}

export async function dismissProposal(id: string): Promise<boolean> {
  return (await query(`update tag_proposals set dismissed = true where id = $1 returning id`, [id])).length > 0;
}

/** Remove a proposal once it became a tag. */
export async function removeProposal(id: string): Promise<void> {
  await query(`delete from tag_proposals where id = $1`, [id]);
}
