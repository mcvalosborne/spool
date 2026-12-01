import { z } from "zod";
import { query } from "./db";

export const NOTICE_KINDS = ["comment", "finished", "half"] as const;

const timeZone = z
  .string()
  .min(1)
  .max(64)
  .refine((tz) => {
    try {
      new Intl.DateTimeFormat("en-GB", { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, "Unknown time zone.");

/**
 * How the owner hears about views and comments.
 * Settings saved before hour, weekday, timeZone and kinds existed still parse: the new fields take their defaults.
 */
export const notifySchema = z.strictObject({
  email: z.union([z.email().max(254), z.literal("")]),
  /** each: one email per event (at most 12 an hour, the rest wait for the summary); daily or weekly: one summary. */
  mode: z.enum(["off", "each", "daily", "weekly"]),
  /** Local hour the summary goes out, 0–23. */
  hour: z.number().int().min(0).max(23).default(9),
  /** Day of the weekly summary, 0 = Sunday … 6 = Saturday. */
  weekday: z.number().int().min(0).max(6).default(1),
  timeZone: timeZone.default("Europe/London"),
  /** Which events are recorded and emailed. */
  kinds: z
    .array(z.enum(NOTICE_KINDS))
    .max(3)
    .default([...NOTICE_KINDS])
    .transform((list) => [...new Set(list)]),
});
export type NotifySettings = z.infer<typeof notifySchema>;

export const NOTIFY_DEFAULT: NotifySettings = notifySchema.parse({ email: "", mode: "off" });

export async function getNotifySettings(): Promise<NotifySettings> {
  const rows = await query<{ value: unknown }>(`select value from settings where key = 'notify'`);
  const raw = rows[0]?.value;
  const parsed = notifySchema.safeParse(typeof raw === "string" ? JSON.parse(raw) : raw);
  return parsed.success ? parsed.data : NOTIFY_DEFAULT;
}

export async function saveNotifySettings(value: NotifySettings): Promise<void> {
  await query(
    `insert into settings (key, value) values ('notify', $1::text::jsonb)
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [JSON.stringify(value)],
  );
}

/** The owner's local hour and weekday at `now`. */
export function localTime(now: Date, tz: string): { hour: number; weekday: number; day: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      hour: "numeric",
      hourCycle: "h23",
      weekday: "short",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday ?? "");
  return { hour: Number(parts.hour), weekday, day: `${parts.year}-${parts.month}-${parts.day}` };
}

/**
 * Whether the summary is due at `now`: on or after the chosen hour of the local day
 * (and the chosen weekday for weekly). The caller's once-a-day claim stops repeats, so
 * a skipped DST hour, a half-hour time zone or a missed cron run still sends that day.
 * "Each time" also gets a daily summary, for anything held back by the hourly cap.
 */
export function summaryDue(s: NotifySettings, now: Date): boolean {
  if (s.mode === "off" || !s.email) return false;
  const t = localTime(now, s.timeZone);
  if (t.hour < s.hour) return false;
  return s.mode !== "weekly" || t.weekday === s.weekday;
}
