import { query } from "./db";

export interface Limit {
  scope: string;
  max: number;
  windowSec: number;
}

export const UNLOCK_LIMIT: Limit = { scope: "unlock", max: 8, windowSec: 15 * 60 };
export const LOGIN_LIMIT: Limit = { scope: "login", max: 8, windowSec: 15 * 60 };
export const CODE_SEND_IP_LIMIT: Limit = { scope: "code-ip", max: 5, windowSec: 15 * 60 };
export const CODE_SEND_EMAIL_LIMIT: Limit = { scope: "code-email", max: 3, windowSec: 15 * 60 };
export const COMMENT_LIMIT: Limit = { scope: "comment", max: 12, windowSec: 5 * 60 };
export const CONNECT_LIMIT: Limit = { scope: "connect", max: 10, windowSec: 15 * 60 };

/** True when this key already has `max` hits inside the window. */
export async function isLimited(limit: Limit, key: string): Promise<boolean> {
  const rows = await query<{ n: number }>(
    `select count(*)::int as n from rate_limit_hits
      where scope = $1 and key = $2 and at > now() - ($3::int * interval '1 second')`,
    [limit.scope, key, limit.windowSec],
  );
  return (rows[0]?.n ?? 0) >= limit.max;
}

export async function recordHit(limit: Limit, key: string): Promise<void> {
  await query(`insert into rate_limit_hits (scope, key) values ($1, $2)`, [limit.scope, key]);
  if (Math.random() < 0.02) {
    await query(`delete from rate_limit_hits where at < now() - interval '1 day'`);
  }
}

export async function clearHits(limit: Limit, key: string): Promise<void> {
  await query(`delete from rate_limit_hits where scope = $1 and key = $2`, [limit.scope, key]);
}
