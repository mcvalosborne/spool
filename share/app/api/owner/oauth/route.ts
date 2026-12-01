import { z } from "zod";
import { createConnectCode } from "@/lib/devices";
import { baseUrl, fail, json, readJson, route } from "@/lib/http";
import { approvedRedirect, checkAuthorize } from "@/lib/oauth";
import { requireOwner } from "@/lib/owner-route";

export const dynamic = "force-dynamic";

const bodySchema = z.record(z.string(), z.string().max(4000));

/** The owner pressed Allow on /oauth/authorize. Returns the address that hands the app its one-time code. */
export const POST = route(async (req) => {
  const denied = requireOwner(req);
  if (denied) return denied;
  const body = await readJson(req, bodySchema, 32 * 1024);
  if (!body.ok) return body.response;
  const checked = checkAuthorize(body.data);
  if (!checked.ok) return fail(400, "invalid_request", checked.reason);
  const { request, client } = checked;
  const code = await createConnectCode(request.code_challenge, client.name, {
    clientId: request.client_id,
    redirectUri: request.redirect_uri,
  });
  return json({ url: approvedRedirect(request, code, baseUrl(req)) });
});
