import pkg from "@/package.json";
import { json, requireBearer, route } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = route(async (req) => {
  const denied = await requireBearer(req);
  if (denied) return denied;
  return json({ ok: true, version: pkg.version });
});
