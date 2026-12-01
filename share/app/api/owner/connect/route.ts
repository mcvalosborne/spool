import { connectRequestSchema } from "@/lib/connect";
import { createConnectCode } from "@/lib/devices";
import { baseUrl, json, readJson, route } from "@/lib/http";
import { requireOwner } from "@/lib/owner-route";

export const dynamic = "force-dynamic";

/** The owner pressed Connect. Returns the spool:// link that hands the Mac a one-time code. */
export const POST = route(async (req) => {
  const denied = requireOwner(req);
  if (denied) return denied;
  const body = await readJson(req, connectRequestSchema);
  if (!body.ok) return body.response;
  const code = await createConnectCode(body.data.challenge, body.data.name);
  const link = new URL("spool://connect");
  link.searchParams.set("code", code);
  link.searchParams.set("state", body.data.state);
  link.searchParams.set("server", baseUrl(req));
  return json({ url: link.toString() });
});
