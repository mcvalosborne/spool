import { query, toIso } from "./db";
import { randomId } from "./ids";
import { findTagByName } from "./tags";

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

/**
 * Record proposed tags for a video. A name that's already a tag is ignored; one already proposed
 * gains the video; one the owner dismissed stays dismissed.
 */
export async function addProposals(
  videoId: string | null,
  items: Array<{ name: string; description?: string; videos?: string[] }>,
  source: "ai" | "mac",
): Promise<number> {
  let added = 0;
  for (const item of items.slice(0, 10)) {
    const name = cleanName(item.name);
    if (name.length < 2 || name.split(" ").length > 5) continue;
    if (await findTagByName(name)) continue;
    const videos = [...new Set([...(item.videos ?? []), ...(videoId ? [videoId] : [])])].slice(0, 200);
    const description = oneLine(item.description ?? "").slice(0, 300);
    const rows = await query<{ id: string; inserted: boolean }>(
      `insert into tag_proposals (id, name, description, videos, source)
       values ($1, $2, $3, $4::text::jsonb, $5)
       on conflict (lower(name)) do update
         set videos = (select coalesce(jsonb_agg(distinct v), '[]'::jsonb)
                         from jsonb_array_elements(tag_proposals.videos || excluded.videos) v),
             description = case when tag_proposals.description = '' then excluded.description else tag_proposals.description end
       returning id, (xmax = 0) as inserted`,
      [randomId(12), name, description, JSON.stringify(videos), source],
    );
    if (rows[0]?.inserted) added++;
  }
  return added;
}

export async function listProposals(): Promise<Proposal[]> {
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
