import { getBrand, isBranded } from "@/lib/brand";
import { getRepoInfo, GITHUB_REPO } from "@/lib/github";
import { llmsTxt } from "@/lib/marketing";

export const revalidate = 3600;

function origin(): string {
  return (process.env.PUBLIC_BASE_URL ?? "").trim().replace(/\/+$/, "") || "https://spool.cam";
}

/** A plain-text summary of Spool for AI assistants (llmstxt.org). Not served on white-labelled sites. */
export async function GET(): Promise<Response> {
  if (isBranded(await getBrand())) return new Response("Not found", { status: 404 });
  const repo = (await getRepoInfo())?.url ?? `https://github.com/${GITHUB_REPO}`;
  return new Response(llmsTxt(origin(), repo), {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}
