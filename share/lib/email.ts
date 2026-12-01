import { env } from "./env";

export type EmailMode = "resend" | "console" | "off";

/**
 * How one-time codes reach viewers.
 *   EMAIL_VERIFY=console|off  explicit override (tests, local trials)
 *   RESEND_API_KEY set        send real mail through Resend
 *   NODE_ENV=development      print the code to the server console
 *   otherwise                 off: the email gate accepts a typed address unverified
 */
export function emailMode(source: NodeJS.ProcessEnv = process.env): EmailMode {
  const override = (source.EMAIL_VERIFY ?? "").trim().toLowerCase();
  if (override === "console" || override === "off") return override;
  if ((source.RESEND_API_KEY ?? "").trim()) return "resend";
  return source.NODE_ENV === "development" ? "console" : "off";
}

/**
 * True only on a local dev server that prints codes instead of mailing them.
 * The unlock route then hands the code back so the page can show it; never
 * in production, even if EMAIL_VERIFY=console is set there.
 */
export function showsCodeOnPage(
  source: NodeJS.ProcessEnv = process.env,
): boolean {
  return source.NODE_ENV === "development" && emailMode(source) === "console";
}

export interface SentMail {
  to: string;
  subject: string;
  text: string;
  /** Where a reply goes. The sender address does not receive mail. */
  replyTo?: string;
}

const mailHooks = globalThis as unknown as {
  __spoolMailSink?: ((mail: SentMail) => void) | null;
};

/** Test hook: route every owner notice to `sink` instead of the network. Pass null to stop. */
export function captureMail(sink: ((mail: SentMail) => void) | null): void {
  mailHooks.__spoolMailSink = sink;
}

/** True when real mail can go out (Resend key and sender set). */
export function canSendMail(source: NodeJS.ProcessEnv = process.env): boolean {
  return !!(source.RESEND_API_KEY ?? "").trim() && !!(source.EMAIL_FROM ?? "").trim();
}

/** Plain-text mail through Resend. Throws when the send fails. */
export async function sendMail(mail: SentMail): Promise<void> {
  if (mailHooks.__spoolMailSink) {
    mailHooks.__spoolMailSink(mail);
    return;
  }
  if (!canSendMail()) throw new Error("Email is not set up: RESEND_API_KEY and EMAIL_FROM are needed.");
  await resend(mail);
}

async function resend(mail: SentMail): Promise<void> {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${(process.env.RESEND_API_KEY ?? "").trim()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: (process.env.EMAIL_FROM ?? "").trim(),
      to: [mail.to],
      subject: mail.subject,
      text: mail.text,
      ...(mail.replyTo ? { reply_to: mail.replyTo } : {}),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Resend answered ${res.status}.`);
}

export interface SentCode {
  to: string;
  code: string;
  subject: string;
  text: string;
}

const hooks = globalThis as unknown as {
  __spoolCodeSink?: ((mail: SentCode) => void) | null;
};

/** Test hook: route every code to `sink` instead of the console or the network. Pass null to stop. */
export function captureCodes(sink: ((mail: SentCode) => void) | null): void {
  hooks.__spoolCodeSink = sink;
}

const oneLine = (s: string) => s.replace(/[\r\n\t]+/g, " ").trim();

export function composeCodeEmail(
  to: string,
  code: string,
  videoTitle?: string | null,
): SentCode {
  const owner = oneLine(env().ownerName);
  const title = videoTitle ? oneLine(videoTitle).slice(0, 200) : "";
  const subject = owner
    ? `Your code to watch ${owner}'s video`
    : "Your code to watch a shared video";
  const text = [
    `Your code is ${code}`,
    "",
    `It is valid for 10 minutes and works once.${title ? ` It opens "${title}".` : ""}`,
    "",
    "If you did not ask for this, ignore this email.",
  ].join("\n");
  return { to, code, subject, text };
}

/** Deliver a one-time code. Throws when a real send fails, so the caller can tell the viewer. */
export async function sendCode(
  to: string,
  code: string,
  videoTitle?: string | null,
): Promise<void> {
  const mail = composeCodeEmail(to, code, videoTitle);
  if (hooks.__spoolCodeSink) {
    hooks.__spoolCodeSink(mail);
    return;
  }
  const mode = emailMode();
  if (mode === "off") return;
  if (mode === "console") {
    console.log(`[spool] email code for ${to}: ${code} (valid 10 minutes)`);
    return;
  }

  if (!(process.env.EMAIL_FROM ?? "").trim()) throw new Error("EMAIL_FROM is not set.");
  await resend({ to, subject: mail.subject, text: mail.text });
}
