import { baseUrl, json } from "@/lib/http";
import { CORS, protectedResourceMetadata } from "@/lib/oauth";

export const dynamic = "force-dynamic";

/** Served at /.well-known/oauth-protected-resource and …/api/mcp (clients try both). */
export function GET(req: Request) {
  return json(protectedResourceMetadata(baseUrl(req)), 200, CORS);
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
