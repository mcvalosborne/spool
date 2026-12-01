import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ConnectApprove } from "@/components/connect-controls";
import { SpoolMark } from "@/components/icons";
import { connectRequestSchema } from "@/lib/connect";
import { isOwnerPage, pageBaseUrl } from "@/lib/page-context";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Connect a Mac · Spool" };

/** Opened by the Mac app's "Connect" button. The owner approves, and the Mac gets its own token. */
export default async function ConnectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const parsed = connectRequestSchema.safeParse({
    challenge: sp.challenge,
    state: sp.state,
    name: sp.name,
  });

  if (parsed.success && !(await isOwnerPage())) {
    const back = new URLSearchParams(parsed.data).toString();
    redirect(`/login?next=${encodeURIComponent(`/connect?${back}`)}`);
  }

  const host = new URL(await pageBaseUrl()).host;
  return (
    <main className="center">
      <div className="panel card">
        <p className="wordmark" style={{ marginBottom: 14 }}>
          <SpoolMark size={18} />
          Spool
        </p>
        {parsed.success ? (
          <>
            <h1>Connect this Mac?</h1>
            <p className="muted">
              <b className="connect-name">{parsed.data.name}</b> will be able to upload recordings to {host} and
              change their share links. You can disconnect it from your dashboard at any time.
            </p>
            <ConnectApprove request={parsed.data} />
          </>
        ) : (
          <>
            <h1>Open this from Spool</h1>
            <p className="muted">
              This page is opened by the Connect button in the Spool app&apos;s Settings. Start there and try again.
            </p>
          </>
        )}
      </div>
    </main>
  );
}
