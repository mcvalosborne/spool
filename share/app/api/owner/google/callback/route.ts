import { safeEqual } from "@/lib/crypto";
import { env } from "@/lib/env";
import { exchangeGoogleCode, GOOGLE_CALLBACK_PATH } from "@/lib/google";
import { baseUrl, fail, route } from "@/lib/http";
import {
  clearGoogleFlowCookie,
  GOOGLE_FLOW_COOKIE,
  ownerCookie,
  parseCookies,
  readGoogleFlow,
} from "@/lib/session";

export const dynamic = "force-dynamic";

/** Google sends the browser back here. Every outcome clears the flow cookie, so a code and state work once. */
export const GET = route(async (req) => {
  const config = env().google;
  if (!config) return fail(404, "google_off", "Google sign-in is not set up on this site.");

  const base = baseUrl(req);
  const params = new URL(req.url).searchParams;
  const flow = readGoogleFlow(parseCookies(req.headers.get("cookie"))[GOOGLE_FLOW_COOKIE]);

  const redirect = (path: string, ...cookies: string[]) => {
    const headers = new Headers({ Location: `${base}${path}`, "Cache-Control": "no-store" });
    for (const c of [clearGoogleFlowCookie(), ...cookies]) headers.append("Set-Cookie", c);
    return new Response(null, { status: 303, headers });
  };
  const back = (error: string) => {
    const q = new URLSearchParams({ error });
    if (flow && flow.next !== "/dashboard") q.set("next", flow.next);
    return redirect(`/login?${q.toString()}`);
  };

  if (params.get("error")) return back("google_cancelled");
  const state = params.get("state") ?? "";
  const code = params.get("code") ?? "";
  if (!flow || !state || !safeEqual(state, flow.state)) return back("google_state");
  if (!code) return back("google_failed");

  const result = await exchangeGoogleCode(
    config,
    `${base}${GOOGLE_CALLBACK_PATH}`,
    code,
    flow.codeVerifier,
    flow.nonce,
  );
  if (!result.ok) {
    if (result.reason === "not_allowed" || result.reason === "unverified") return back(`google_${result.reason}`);
    return back("google_failed");
  }
  return redirect(flow.next, ownerCookie());
});
