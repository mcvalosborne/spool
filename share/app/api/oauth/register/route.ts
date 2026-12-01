import { fail, json, readJson, route } from "@/lib/http";
import { CORS, registerClient, registerSchema } from "@/lib/oauth";

export const dynamic = "force-dynamic";

/** RFC 7591 dynamic client registration. Nothing is stored: the client_id carries the details, signed. */
export const POST = route(async (req) => {
  const body = await readJson(req, registerSchema, 16 * 1024);
  if (!body.ok) return fail(400, "invalid_client_metadata", "Send redirect_uris (https, or http on localhost).", CORS);
  const client = registerClient(body.data);
  if (!client) return fail(400, "invalid_redirect_uri", "Redirect addresses must be https, or http on localhost.", CORS);
  return json(
    {
      client_id: client.clientId,
      client_name: client.info.name,
      redirect_uris: client.info.redirectUris,
      grant_types: ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      client_id_issued_at: Math.floor(Date.now() / 1000),
    },
    201,
    CORS,
  );
});
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
