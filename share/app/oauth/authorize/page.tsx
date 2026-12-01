import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SpoolMark } from "@/components/icons";
import { OAuthApprove } from "@/components/oauth-approve";
import { checkAuthorize } from "@/lib/oauth";
import { isOwnerPage, pageBaseUrl } from "@/lib/page-context";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Connect an app · Spool", robots: { index: false, follow: false } };

/** An AI app (Claude, or any MCP client) asks to manage this site's videos. The owner allows it here. */
export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const params = Object.fromEntries(
    Object.entries(sp).filter((e): e is [string, string] => typeof e[1] === "string"),
  );
  const checked = checkAuthorize(params);

  if (checked.ok && !(await isOwnerPage())) {
    const back = new URLSearchParams(params).toString();
    redirect(`/login?next=${encodeURIComponent(`/oauth/authorize?${back}`)}`);
  }

  const host = new URL(await pageBaseUrl()).host;
  let deny = "";
  if (checked.ok) {
    const u = new URL(checked.request.redirect_uri);
    u.searchParams.set("error", "access_denied");
    if (checked.request.state !== undefined) u.searchParams.set("state", checked.request.state);
    deny = u.toString();
  }

  return (
    <main className="center">
      <div className="panel card">
        <p className="wordmark" style={{ marginBottom: 14 }}>
          <SpoolMark size={18} />
          Spool
        </p>
        {checked.ok ? (
          <>
            <h1>Connect {checked.client.name}?</h1>
            <p className="muted">
              <b className="connect-name">{checked.client.name}</b> will be able to see your videos on {host}, read
              their transcripts and viewer stats, change share links, and set your brand. It can&apos;t delete videos.
            </p>
            <p className="small muted">
              It will return to <span className="num">{new URL(checked.request.redirect_uri).host}</span>. You can
              disconnect it from your dashboard at any time.
            </p>
            <OAuthApprove params={params} denyUrl={deny} />
          </>
        ) : (
          <>
            <h1>Can&apos;t connect this app</h1>
            <p className="muted">{checked.reason}</p>
          </>
        )}
      </div>
    </main>
  );
}
