import { timingSafeEqual } from "node:crypto";
import { baseUrl, fail, json, route } from "@/lib/http";
import { runSummaryIfDue } from "@/lib/notify";
import { finishPendingTranscripts } from "@/lib/transcribe";

export const dynamic = "force-dynamic";

/** Vercel Cron calls this every hour with `Authorization: Bearer $CRON_SECRET`; the summary goes out at the owner's chosen hour. */
export const GET = route(async (req) => {
  const secret = (process.env.CRON_SECRET ?? "").trim();
  const given = req.headers.get("authorization") ?? "";
  const want = `Bearer ${secret}`;
  const ok = secret.length >= 16 && given.length === want.length && timingSafeEqual(Buffer.from(given), Buffer.from(want));
  if (!ok) return fail(401, "unauthorized", "Not allowed.");
  const base = (process.env.PUBLIC_BASE_URL ?? "").trim().replace(/\/+$/, "") || baseUrl(req);
  // Transcripts the webhook couldn't deliver are picked up here too.
  const transcripts = await finishPendingTranscripts().catch(() => 0);
  return json({ ...(await runSummaryIfDue(base)), transcripts });
});
