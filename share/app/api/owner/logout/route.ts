import { crossOrigin, json, route, sameOrigin } from "@/lib/http";
import { clearOwnerCookie } from "@/lib/session";

export const dynamic = "force-dynamic";

export const POST = route(async (req) => {
  if (!sameOrigin(req)) return crossOrigin();
  return json({ ok: true }, 200, { "Set-Cookie": clearOwnerCookie() });
});
