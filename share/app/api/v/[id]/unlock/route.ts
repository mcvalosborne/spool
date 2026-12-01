import { z } from "zod";
import { sha256Hex, verifyPassword } from "@/lib/crypto";
import { emailMode, sendCode, showsCodeOnPage } from "@/lib/email";
import { checkCode, discardCode, issueCode } from "@/lib/email-codes";
import {
  crossOrigin,
  fail,
  ipHash,
  json,
  notAvailable,
  readJson,
  route,
  sameOrigin,
} from "@/lib/http";
import { isVideoId } from "@/lib/ids";
import {
  CODE_SEND_EMAIL_LIMIT,
  CODE_SEND_IP_LIMIT,
  isLimited,
  recordHit,
  UNLOCK_LIMIT,
} from "@/lib/ratelimit";
import { viewerCookie } from "@/lib/session";
import { getVideo, isAvailable, isGated } from "@/lib/videos";

export const dynamic = "force-dynamic";

const unlockSchema = z.object({
  password: z.string().max(200).optional(),
  email: z.email().max(254).optional(),
  code: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
});

const tooMany = (
  windowSec: number,
  message = "Too many attempts. Try again in a few minutes.",
) =>
  fail(429, "too_many_attempts", message, { "Retry-After": String(windowSec) });

export const POST = route<{ id: string }>(async (req, { id }) => {
  if (!sameOrigin(req)) return crossOrigin();
  const video = isVideoId(id) ? await getVideo(id) : null;
  if (!video || !isAvailable(video)) return notAvailable();

  const body = await readJson(req, unlockSchema);
  if (!body.ok) return body.response;
  if (!isGated(video)) return json({ ok: true });

  const ip = ipHash(req);
  const key = `${video.id}:${ip}`;
  if (await isLimited(UNLOCK_LIMIT, key))
    return tooMany(UNLOCK_LIMIT.windowSec);

  const email = body.data.email?.toLowerCase() ?? null;
  if (video.requireEmail && !email)
    return fail(400, "email_required", "Enter your email to watch.");

  // The password comes first on every step: without it, this route never sends mail or tests a code.
  if (video.passwordHash) {
    const ok =
      !!body.data.password &&
      (await verifyPassword(body.data.password, video.passwordHash));
    if (!ok) {
      await recordHit(UNLOCK_LIMIT, key);
      return fail(401, "invalid_credentials", "That password is not right.");
    }
  }

  // No email gate, or no way to send mail: the typed address is taken as given (unverified).
  if (!video.requireEmail || !email || emailMode() === "off") {
    return json({ ok: true }, 200, {
      "Set-Cookie": viewerCookie(
        video.id,
        video.passwordHash,
        video.requireEmail ? email : null,
      ),
    });
  }

  const code = body.data.code;
  if (!code) {
    // Step 1: send a code. The answer is the same for every address.
    const emailKey = `${video.id}:${sha256Hex(email)}`;
    if (
      (await isLimited(CODE_SEND_IP_LIMIT, key)) ||
      (await isLimited(CODE_SEND_EMAIL_LIMIT, emailKey))
    ) {
      return tooMany(
        CODE_SEND_IP_LIMIT.windowSec,
        "Too many codes requested. Try again in a few minutes.",
      );
    }
    await recordHit(CODE_SEND_IP_LIMIT, key);
    await recordHit(CODE_SEND_EMAIL_LIMIT, emailKey);
    const fresh = await issueCode(video.id, email);
    try {
      // The title stays out of the mail when the link also has a password.
      await sendCode(email, fresh, video.passwordHash ? null : video.title);
    } catch (err) {
      console.error(
        "[spool] sending an email code failed:",
        err instanceof Error ? err.message : err,
      );
      await discardCode(video.id, email);
      return fail(
        502,
        "email_failed",
        "We could not send the code. Try again in a moment.",
      );
    }
    return json(
      showsCodeOnPage()
        ? { ok: false, needsCode: true, devCode: fresh }
        : { ok: false, needsCode: true },
    );
  }

  // Step 2: check the code.
  const result = await checkCode(video.id, email, code);
  if (result === "wrong")
    return fail(
      401,
      "invalid_code",
      "That code is not right. Check it and try again.",
    );
  if (result === "locked")
    return fail(429, "code_locked", "Too many wrong tries. Send a new code.");
  if (result === "expired")
    return fail(
      410,
      "code_expired",
      "That code has expired or was already used. Send a new code.",
    );

  return json({ ok: true }, 200, {
    "Set-Cookie": viewerCookie(video.id, video.passwordHash, email, true),
  });
});
