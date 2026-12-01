import { safeNextPath } from "@/lib/connect";
import { env } from "@/lib/env";
import { GOOGLE_CALLBACK_PATH, googleAuthUrl, randomToken } from "@/lib/google";
import { baseUrl, fail, route } from "@/lib/http";
import { googleFlowCookie } from "@/lib/session";

export const dynamic = "force-dynamic";

/** "Sign in with Google" button target. Sets the short-lived flow cookie and sends the browser to Google. */
export const GET = route(async (req) => {
  const config = env().google;
  if (!config) return fail(404, "google_off", "Google sign-in is not set up on this site.");

  const next = safeNextPath(new URL(req.url).searchParams.get("next")) ?? "/dashboard";
  const flow = { state: randomToken(), codeVerifier: randomToken(), nonce: randomToken(), next };
  const location = googleAuthUrl(config, `${baseUrl(req)}${GOOGLE_CALLBACK_PATH}`, flow);
  return new Response(null, {
    status: 303,
    headers: { Location: location, "Cache-Control": "no-store", "Set-Cookie": googleFlowCookie(flow) },
  });
});
