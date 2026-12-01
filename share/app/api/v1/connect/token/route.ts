import { z } from "zod";
import { redeemConnectCode } from "@/lib/devices";
import { fail, ipHash, json, readJson, route } from "@/lib/http";
import { CONNECT_LIMIT, isLimited, recordHit } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

const tokenSchema = z.object({
  code: z.string().min(20).max(100),
  verifier: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/),
});

/** The Mac swaps its one-time code (plus the PKCE verifier) for a device token. */
export const POST = route(async (req) => {
  const key = ipHash(req);
  if (await isLimited(CONNECT_LIMIT, key)) {
    return fail(429, "too_many_attempts", "Too many attempts. Try again in a few minutes.");
  }
  const body = await readJson(req, tokenSchema);
  if (!body.ok) return body.response;
  const result = await redeemConnectCode(body.data.code, body.data.verifier);
  if (!result) {
    await recordHit(CONNECT_LIMIT, key);
    return fail(400, "invalid_code", "That sign-in link has expired or was already used. Try connecting again.");
  }
  return json({ token: result.token, device: result.device });
});
