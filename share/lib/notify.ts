import { after } from "next/server";
import { query } from "./db";
import { canSendMail, sendMail } from "./email";
import { formatDuration } from "./format";
import { getNotifySettings, localTime, summaryDue } from "./settings";
import type { Video } from "./videos";

/** What happened, as stored in the notices table. */
export type NoticeKind = "half" | "finished" | "comment";

export interface NoticeDetail {
  /** Viewer's email when the link asked for one, otherwise null. */
  email?: string | null;
  name?: string | null;
  body?: string | null;
  atSec?: number | null;
  place?: string | null;
}

/** Above this many emails in an hour, "each" mode waits and the rest go out in the daily digest. */
export const HOURLY_CAP = 12;

const oneLine = (s: string) => s.replace(/[\r\n\t]+/g, " ").trim();

/**
 * Records that something happened and, in "each" mode, emails the owner straight away.
 * `ref` makes it happen once: the viewing session for milestones, the comment id for comments.
 */
export async function notice(
  video: Video,
  kind: NoticeKind,
  ref: string,
  detail: NoticeDetail,
  base: string | null,
): Promise<void> {
  const settings = await getNotifySettings();
  if (settings.mode === "off" || !settings.email) return;
  if (!settings.kinds.includes(kind)) return;
  const rows = await query<{ id: string }>(
    `insert into notices (video_id, kind, ref, detail) values ($1, $2, $3, $4::text::jsonb)
     on conflict (video_id, kind, ref) do nothing returning id`,
    [video.id, kind, ref.slice(0, 80), JSON.stringify(detail)],
  );
  const id = rows[0]?.id;
  if (!id || settings.mode !== "each" || !canSendMailOrHooked()) return;
  const recent = await query<{ n: number }>(
    `select count(*)::int as n from notices
      where sent_at > now() - interval '1 hour' and not (detail ? 'digest')`,
  );
  if ((recent[0]?.n ?? 0) >= HOURLY_CAP) return;
  const mail = composeNotice(video, kind, detail, base);
  await sendMail({ to: settings.email, ...mail });
  await query(`update notices set sent_at = now() where id = $1`, [id]);
}

/** Runs `notice` after the response is sent, so viewers never wait on email. Failures are logged, not thrown. */
export function noticeLater(
  video: Video,
  kind: NoticeKind,
  ref: string,
  detail: NoticeDetail,
  base: string | null,
): void {
  const run = async () => {
    try {
      await notice(video, kind, ref, detail, base);
    } catch (error) {
      console.error(
        "[spool] notice failed",
        error instanceof Error ? error.message : error,
      );
    }
  };
  try {
    after(run);
  } catch {
    // outside a request (tests, scripts): just run it
    void run();
  }
}

function who(detail: NoticeDetail): string {
  const name = detail.name ? oneLine(detail.name).slice(0, 60) : "";
  const email = detail.email ? oneLine(detail.email).slice(0, 254) : "";
  if (name && email) return `${name} (${email})`;
  if (email) return email;
  if (name) return name;
  return detail.place
    ? `Someone in ${oneLine(detail.place).slice(0, 80)}`
    : "Someone";
}

export function describe(
  kind: NoticeKind,
  detail: NoticeDetail,
  title: string,
): string {
  const t = `"${oneLine(title).slice(0, 120)}"`;
  switch (kind) {
    case "half":
      return `${who(detail)} watched half of ${t}`;
    case "finished":
      return `${who(detail)} watched ${t} to the end`;
    case "comment": {
      const at =
        detail.atSec != null ? ` at ${formatDuration(detail.atSec)}` : "";
      return `${who(detail)} commented on ${t}${at}`;
    }
  }
}

/** Footer line saying where a reply goes. */
const NO_REPLY = "Replies to this address aren't read.";

/** A viewer address that is safe to put in Reply-To, or null. */
function replyAddress(detail: NoticeDetail): string | null {
  const email = detail.email ? oneLine(detail.email).slice(0, 254) : "";
  return /^[^\s@<>",]+@[^\s@<>",]+\.[^\s@<>",]+$/.test(email) ? email : null;
}

export function composeNotice(
  video: Video,
  kind: NoticeKind,
  detail: NoticeDetail,
  base: string | null,
) {
  const line = describe(kind, detail, video.title);
  const replyTo = replyAddress(detail);
  const name = detail.name ? oneLine(detail.name).slice(0, 60) : replyTo;
  const text = [
    line + ".",
    ...(kind === "comment" && detail.body
      ? ["", oneLine(detail.body).slice(0, 1000)]
      : []),
    ...(base ? ["", `Viewing data: ${base}/dashboard/${video.id}`] : []),
    "",
    replyTo ? `Reply to this email to write to ${name}.` : NO_REPLY,
    base
      ? `Change these emails on your dashboard: ${base}/dashboard/settings#notify`
      : "Change these emails on your dashboard.",
  ].join("\n");
  return { subject: line, text, ...(replyTo ? { replyTo } : {}) };
}

/**
 * Called every hour by the cron job. Sends the summary when it is due in the owner's
 * time zone, once per day (the guard stops a retried or repeated call sending twice).
 */
export async function runSummaryIfDue(base: string, now = new Date()): Promise<{ due: boolean; sent: number }> {
  const settings = await getNotifySettings();
  if (!summaryDue(settings, now)) return { due: false, sent: 0 };
  const day = localTime(now, settings.timeZone).day;
  const claimed = await query<{ key: string }>(
    `insert into settings (key, value) values ('summary_sent', $1::text::jsonb)
     on conflict (key) do update set value = excluded.value, updated_at = now()
       where settings.value is distinct from excluded.value
     returning key`,
    [JSON.stringify(day)],
  );
  if (claimed.length === 0) return { due: true, sent: 0 };
  try {
    return { due: true, ...(await sendDigest(base)) };
  } catch (error) {
    // Give the day back so the next hourly call tries again.
    await query(
      `update settings set value = 'null'::jsonb, updated_at = now()
        where key = 'summary_sent' and value = $1::text::jsonb`,
      [JSON.stringify(day)],
    );
    throw error;
  }
}

/** Sends one summary of everything not yet emailed. */
export async function sendDigest(base: string): Promise<{ sent: number }> {
  const settings = await getNotifySettings();
  if (settings.mode === "off" || !settings.email || !canSendMailOrHooked())
    return { sent: 0 };
  const rows = await query<{
    id: string;
    kind: NoticeKind;
    detail: unknown;
    title: string;
    video_id: string;
    created_at: unknown;
  }>(
    `select n.id, n.kind, n.detail, n.video_id, n.created_at, v.title
       from notices n join videos v on v.id = n.video_id
      where n.sent_at is null order by n.created_at limit 500`,
  );
  if (rows.length === 0) return { sent: 0 };
  const lines = rows.map((r) => {
    const detail = (
      typeof r.detail === "string" ? JSON.parse(r.detail) : r.detail
    ) as NoticeDetail;
    return `• ${describe(r.kind, detail, r.title)}`;
  });
  const views = rows.filter((r) => r.kind !== "comment").length;
  const comments = rows.length - views;
  const parts = [
    views && `${views} viewing update${views === 1 ? "" : "s"}`,
    comments && `${comments} comment${comments === 1 ? "" : "s"}`,
  ]
    .filter(Boolean)
    .join(" and ");
  await sendMail({
    to: settings.email,
    subject: `Spool: ${parts}`,
    text: [
      ...lines,
      "",
      `Dashboard: ${base}/dashboard`,
      "",
      NO_REPLY,
      `Change these emails: ${base}/dashboard/settings#notify`,
    ].join("\n"),
  });
  await query(
    `update notices set sent_at = now(), detail = detail || '{"digest": true}'::jsonb
      where id = any($1::bigint[])`,
    [rows.map((r) => r.id)],
  );
  // Old sent notices are only kept for the de-duplication window.
  await query(`delete from notices where sent_at < now() - interval '90 days'`);
  return { sent: rows.length };
}

const hooks = globalThis as unknown as { __spoolMailSink?: unknown };
const canSendMailOrHooked = () => !!hooks.__spoolMailSink || canSendMail();

/** A one-off email so the owner can check delivery without waiting for a viewer. */
export async function sendTestEmail(to: string, base: string): Promise<void> {
  if (!canSendMailOrHooked()) throw new Error("Email isn't set up on this site yet (RESEND_API_KEY and EMAIL_FROM).");
  await sendMail({
    to,
    subject: "Spool test email",
    text: [
      "This is a test from your Spool share site. Emails about views and comments will come from this address.",
      "",
      "When a link asks viewers for their email, replying to one of these emails writes to that viewer. Otherwise replies to this address aren't read.",
      `Change these emails on your dashboard: ${base}/dashboard/settings#notify`,
    ].join("\n"),
  });
}
