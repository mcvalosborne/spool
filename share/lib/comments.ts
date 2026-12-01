import { z } from "zod";
import { query, toIso } from "./db";
import { randomId } from "./ids";

export const REACTIONS = ["👍", "❤️", "😂", "🎉", "👀", "🤔"] as const;

export const commentSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    body: z.string().trim().min(1).max(2000),
    atSec: z.number().min(0).max(200_000).nullable().optional(),
    kind: z.enum(["comment", "reaction"]).default("comment"),
  })
  .refine((c) => c.kind !== "reaction" || (REACTIONS as readonly string[]).includes(c.body), {
    message: "Unknown reaction.",
    path: ["body"],
  });
export type CommentInput = z.infer<typeof commentSchema>;

export interface Comment {
  id: string;
  kind: "comment" | "reaction";
  name: string;
  body: string;
  atSec: number | null;
  createdAt: string;
}

function mapComment(r: Record<string, unknown>): Comment {
  return {
    id: String(r.id),
    kind: r.kind === "reaction" ? "reaction" : "comment",
    name: String(r.name),
    body: String(r.body),
    atSec: r.at_sec == null ? null : Number(r.at_sec),
    createdAt: toIso(r.created_at)!,
  };
}

const COLUMNS = `id, kind, name, body, at_sec, created_at`;

export async function listComments(videoId: string): Promise<Comment[]> {
  const rows = await query<Record<string, unknown>>(
    `select ${COLUMNS} from comments where video_id = $1 order by seq asc limit 1000`,
    [videoId],
  );
  return rows.map(mapComment);
}

export async function addComment(videoId: string, durationSec: number, input: CommentInput, ipHash: string): Promise<Comment> {
  const atSec = input.atSec == null ? null : Math.min(durationSec, input.atSec);
  const rows = await query<Record<string, unknown>>(
    `insert into comments (id, video_id, kind, name, body, at_sec, ip_hash)
     values ($1, $2, $3, $4, $5, $6::float8, $7) returning ${COLUMNS}`,
    [randomId(16), videoId, input.kind, input.name, input.body, atSec, ipHash],
  );
  return mapComment(rows[0]!);
}

export async function deleteComment(videoId: string, commentId: string): Promise<boolean> {
  const rows = await query(`delete from comments where video_id = $1 and id = $2 returning id`, [videoId, commentId]);
  return rows.length > 0;
}
