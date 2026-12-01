import { z } from "zod";
import { safeEqual } from "@/lib/crypto";
import { env } from "@/lib/env";
import { crossOrigin, fail, ipHash, json, readJson, route, sameOrigin } from "@/lib/http";
import { isLimited, LOGIN_LIMIT, recordHit } from "@/lib/ratelimit";
import { ownerCookie } from "@/lib/session";

export const dynamic = "force-dynamic";

const loginSchema = z.object({ password: z.string().min(1).max(500) });

export const POST = route(async (req) => {
  if (!sameOrigin(req)) return crossOrigin();
  const body = await readJson(req, loginSchema);
  if (!body.ok) return body.response;
  const { ownerPassword } = env();
  if (!ownerPassword) return fail(404, "password_off", "Password sign-in is off. Use Google.");

  const key = ipHash(req);
  if (await isLimited(LOGIN_LIMIT, key)) {
    return fail(429, "too_many_attempts", "Too many attempts. Try again in a few minutes.", {
      "Retry-After": String(LOGIN_LIMIT.windowSec),
    });
  }
  if (!safeEqual(body.data.password, ownerPassword)) {
    await recordHit(LOGIN_LIMIT, key);
    return fail(401, "invalid_credentials", "That password is not right.");
  }
  return json({ ok: true }, 200, { "Set-Cookie": ownerCookie() });
});
