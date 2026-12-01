import { baseUrl, json } from "@/lib/http";
import { authorizationServerMetadata, CORS } from "@/lib/oauth";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  return json(authorizationServerMetadata(baseUrl(req)), 200, CORS);
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
