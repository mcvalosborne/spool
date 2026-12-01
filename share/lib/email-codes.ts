import { randomInt } from "node:crypto";
import { hmac, safeEqual } from "./crypto";
import { query } from "./db";

export const CODE_TTL_MIN = 10;
export const MAX_CODE_ATTEMPTS = 5;

/** Only this HMAC is stored. It is bound to the video and address, so a code cannot be replayed elsewhere. */
const hashCode = (videoId: string, email: string, code: string) =>
  hmac("email-code", `${videoId}\n${email}\n${code}`);

export function generateCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

/** Create a fresh code for this video + email. Any earlier code for the pair stops working. */
export async function issueCode(
  videoId: string,
  email: string,
): Promise<string> {
  const code = generateCode();
  await query(
    `insert into email_codes (video_id, email, code_hash, attempts, expires_at, created_at)
     values ($1, $2, $3, 0, now() + ($4::int * interval '1 minute'), now())
     on conflict (video_id, email) do update
       set code_hash = excluded.code_hash, attempts = 0, expires_at = excluded.expires_at, created_at = now()`,
    [videoId, email, hashCode(videoId, email, code), CODE_TTL_MIN],
  );
  if (Math.random() < 0.05)
    await query(
      `delete from email_codes where expires_at < now() - interval '1 day'`,
    );
  return code;
}

export async function discardCode(
  videoId: string,
  email: string,
): Promise<void> {
  await query(`delete from email_codes where video_id = $1 and email = $2`, [
    videoId,
    email,
  ]);
}

export type CodeCheck = "ok" | "wrong" | "expired" | "locked";

/**
 * Check a code. Every call on a live code counts as an attempt (one atomic UPDATE, so
 * parallel guesses cannot get extra tries). A correct code is deleted: it works once.
 */
export async function checkCode(
  videoId: string,
  email: string,
  code: string,
): Promise<CodeCheck> {
  const rows = await query<{ code_hash: string; attempts: number }>(
    `update email_codes set attempts = attempts + 1
      where video_id = $1 and email = $2 and expires_at > now() and attempts < $3::int
      returning code_hash, attempts`,
    [videoId, email, MAX_CODE_ATTEMPTS],
  );
  const row = rows[0];
  if (!row) {
    const dead = await query(
      `select 1 from email_codes where video_id = $1 and email = $2 and expires_at > now() and attempts >= $3::int`,
      [videoId, email, MAX_CODE_ATTEMPTS],
    );
    return dead.length > 0 ? "locked" : "expired";
  }
  if (safeEqual(row.code_hash, hashCode(videoId, email, code))) {
    await discardCode(videoId, email);
    return "ok";
  }
  return Number(row.attempts) >= MAX_CODE_ATTEMPTS ? "locked" : "wrong";
}
