import { createHash, randomBytes } from "node:crypto";
import { query, transaction } from "./db";
import { randomId } from "./ids";

/** A Mac connected to this site with "Connect to spool.cam". */
export interface Device {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

const CODE_TTL_SEC = 5 * 60;
const TOKEN_PREFIX = "spool_dev_";

const sha256b64 = (s: string) => createHash("sha256").update(s).digest("base64url");

/** PKCE S256: base64url(sha256(verifier)) with no padding. */
export function pkceChallenge(verifier: string): string {
  return sha256b64(verifier);
}

export const isDeviceToken = (token: string) => token.startsWith(TOKEN_PREFIX);

/** Tidy the name the Mac sends: one line, at most 60 characters. */
export function cleanDeviceName(name: string): string {
  const one = name.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return (one || "Mac").slice(0, 60);
}

/** For an AI app connecting over OAuth: the token request must repeat these exactly. */
export interface CodeBinding {
  clientId: string;
  redirectUri: string;
}

/** Called after the owner approves. Returns the one-time code for the spool:// link or the OAuth redirect. */
export async function createConnectCode(challenge: string, deviceName: string, binding?: CodeBinding): Promise<string> {
  const code = randomBytes(32).toString("base64url");
  await query(`delete from connect_codes where expires_at < now()`);
  await query(
    `insert into connect_codes (code_hash, challenge, device_name, expires_at, client_id, redirect_uri)
     values ($1, $2, $3, now() + ($4::int * interval '1 second'), $5, $6)`,
    [sha256b64(code), challenge, cleanDeviceName(deviceName), CODE_TTL_SEC, binding?.clientId ?? null, binding?.redirectUri ?? null],
  );
  return code;
}

/**
 * Swap a code for a device token. The code is deleted on the first try,
 * right or wrong, so it can never be guessed against.
 */
export async function redeemConnectCode(
  code: string,
  verifier: string,
  binding?: CodeBinding,
): Promise<{ token: string; device: Device } | null> {
  return transaction(async (q) => {
    const rows = await q<{
      challenge: string;
      device_name: string;
      live: boolean;
      client_id: string | null;
      redirect_uri: string | null;
    }>(
      `delete from connect_codes where code_hash = $1
       returning challenge, device_name, expires_at > now() as live, client_id, redirect_uri`,
      [sha256b64(code)],
    );
    const row = rows[0];
    if (!row || !row.live || pkceChallenge(verifier) !== row.challenge) return null;
    // A Mac code can't be redeemed as an OAuth code or the other way round.
    if ((row.client_id ?? null) !== (binding?.clientId ?? null)) return null;
    if ((row.redirect_uri ?? null) !== (binding?.redirectUri ?? null)) return null;
    const token = TOKEN_PREFIX + randomBytes(32).toString("base64url");
    const id = randomId(16);
    const inserted = await q<{ created_at: Date }>(
      `insert into devices (id, name, token_hash) values ($1, $2, $3) returning created_at`,
      [id, row.device_name, sha256b64(token)],
    );
    return {
      token,
      device: {
        id,
        name: row.device_name,
        createdAt: new Date(inserted[0]!.created_at).toISOString(),
        lastUsedAt: null,
      },
    };
  });
}

/** True when the token belongs to a connected Mac. Also records when it was last used. */
export async function checkDeviceToken(token: string): Promise<boolean> {
  const rows = await query<{ id: string }>(
    `update devices set last_used_at = now() where token_hash = $1 returning id`,
    [sha256b64(token)],
  );
  return rows.length > 0;
}

export async function listDevices(): Promise<Device[]> {
  const rows = await query<{ id: string; name: string; created_at: Date; last_used_at: Date | null }>(
    `select id, name, created_at, last_used_at from devices order by created_at desc`,
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    createdAt: new Date(r.created_at).toISOString(),
    lastUsedAt: r.last_used_at ? new Date(r.last_used_at).toISOString() : null,
  }));
}

/** Disconnect a Mac: its token stops working at once. */
export async function removeDevice(id: string): Promise<boolean> {
  const rows = await query<{ id: string }>(`delete from devices where id = $1 returning id`, [id]);
  return rows.length > 0;
}
