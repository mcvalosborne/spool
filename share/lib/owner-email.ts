import { randomInt } from "node:crypto";
import { z } from "zod";
import { hmac, safeEqual } from "./crypto";
import { query } from "./db";
import { sendMail } from "./email";
import { env } from "./env";

/**
 * Confirms that the owner controls an address before Spool sends notification emails to it,
 * so a typo or someone else's address never gets mail from the site. Addresses the owner
 * signs in with through Google count as confirmed. Stored in settings under 'notify_emails'.
 */

const TTL_MIN = 10;
const MAX_ATTEMPTS = 5;

const store = z.object({
  verified: z.array(z.string()).default([]),
  pending: z
    .object({ email: z.string(), hash: z.string(), attempts: z.number(), expires: z.number() })
    .nullable()
    .default(null),
  /** Legacy: an address saved before confirmation existed counts as confirmed once. */
  migrated: z.boolean().default(false),
});
type Store = z.infer<typeof store>;

const norm = (e: string) => e.trim().toLowerCase();
const hashCode = (email: string, code: string) => hmac("owner-email-code", `${norm(email)}\n${code}`);

async function read(): Promise<Store> {
  const rows = await query<{ value: unknown }>(`select value from settings where key = 'notify_emails'`);
  const raw = rows[0]?.value;
  const parsed = store.safeParse(typeof raw === "string" ? JSON.parse(raw) : (raw ?? {}));
  return parsed.success ? parsed.data : store.parse({});
}

async function write(s: Store): Promise<void> {
  await query(
    `insert into settings (key, value) values ('notify_emails', $1::text::jsonb)
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [JSON.stringify(s)],
  );
}

/** Addresses the owner signs in with through Google. */
export function signInEmails(): string[] {
  return (env().google?.allowedEmails ?? []).map(norm);
}

/** Confirmed addresses, including Google sign-in addresses and (once) an address saved before codes existed. */
export async function isConfirmed(email: string, legacyEmail?: string): Promise<boolean> {
  const e = norm(email);
  if (!e) return true;
  if (signInEmails().includes(e)) return true;
  const s = await read();
  if (s.verified.includes(e)) return true;
  if (!s.migrated && legacyEmail && norm(legacyEmail) === e) {
    await write({ ...s, verified: [...s.verified, e].slice(-10), migrated: true });
    return true;
  }
  return false;
}

/** Sends a 6-digit code to `email`. Any earlier pending code stops working. */
export async function startConfirmation(email: string): Promise<void> {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const s = await read();
  await write({
    ...s,
    pending: { email: norm(email), hash: hashCode(email, code), attempts: 0, expires: Date.now() + TTL_MIN * 60_000 },
  });
  const base = env().publicBaseUrl;
  const site = base ? new URL(base).host : "your Spool site";
  await sendMail({
    to: email,
    subject: `Your code to confirm notifications from ${site}`,
    text: [
      `Your code is ${code}`,
      "",
      `Enter it in Settings on ${site} to get viewer notifications at this address. It is valid for ${TTL_MIN} minutes and works once.`,
      "",
      "If you didn't ask for this, ignore this email. Nothing will be sent to you.",
    ].join("\n"),
  });
}

export type ConfirmResult = "ok" | "wrong" | "expired" | "locked";

/** Checks a code for the pending address. Five tries, then a new code is needed. */
export async function confirmCode(email: string, code: string): Promise<ConfirmResult> {
  const s = await read();
  const p = s.pending;
  if (!p || p.email !== norm(email) || p.expires < Date.now()) return "expired";
  if (p.attempts >= MAX_ATTEMPTS) return "locked";
  if (safeEqual(p.hash, hashCode(email, code.trim()))) {
    await write({ ...s, pending: null, verified: [...new Set([...s.verified, norm(email)])].slice(-10) });
    return "ok";
  }
  const attempts = p.attempts + 1;
  await write({ ...s, pending: { ...p, attempts } });
  return attempts >= MAX_ATTEMPTS ? "locked" : "wrong";
}

/** The address waiting for a code, if any (shown on the settings page). */
export async function pendingEmail(): Promise<string | null> {
  const p = (await read()).pending;
  return p && p.expires > Date.now() ? p.email : null;
}
