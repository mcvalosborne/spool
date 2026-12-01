import { baseUrl, hasValidBearer, json } from "@/lib/http";
import { handleBody } from "@/lib/mcp";
import { bearerChallenge, CORS } from "@/lib/oauth";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_BYTES = 512 * 1024;

const rpcError = (
  status: number,
  code: number,
  message: string,
  headers: Record<string, string> = {},
) =>
  json({ jsonrpc: "2.0", id: null, error: { code, message } }, status, {
    ...CORS,
    ...headers,
  });

/** MCP over Streamable HTTP (stateless JSON replies). Connect from Claude with this URL. */
export async function POST(req: Request) {
  const base = baseUrl(req);
  if (!(await hasValidBearer(req))) {
    return rpcError(401, -32001, "Sign in required.", {
      "WWW-Authenticate": bearerChallenge(base),
    });
  }
  const text = await req.text();
  if (text.length > MAX_BYTES)
    return rpcError(413, -32600, "Request too large.");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return rpcError(400, -32700, "Parse error");
  }
  try {
    const reply = await handleBody(body, { base });
    if (!reply) return new Response(null, { status: 202, headers: CORS });
    return json(reply, 200, CORS);
  } catch (e) {
    console.error("[spool] mcp failed:", e instanceof Error ? e.message : e);
    return rpcError(500, -32603, "Internal error");
  }
}

/** No server-initiated stream: this server only answers requests. */
export async function GET(req: Request) {
  if (!(await hasValidBearer(req))) {
    return rpcError(401, -32001, "Sign in required.", {
      "WWW-Authenticate": bearerChallenge(baseUrl(req)),
    });
  }
  return new Response(null, {
    status: 405,
    headers: { ...CORS, Allow: "POST" },
  });
}

export const DELETE = () =>
  new Response(null, { status: 405, headers: { ...CORS, Allow: "POST" } });
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
