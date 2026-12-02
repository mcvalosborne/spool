import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SpoolMark } from "@/components/icons";
import { LoginForm } from "@/components/login-form";
import { safeNextPath } from "@/lib/connect";
import { env } from "@/lib/env";
import { getRepoInfo } from "@/lib/github";
import { isOwnerPage } from "@/lib/page-context";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Sign in · Spool" };

/** Set by /api/owner/google/callback when Google sign-in does not go through. */
const GOOGLE_ERRORS: Record<string, string> = {
  google_cancelled: "Google sign-in was cancelled.",
  google_state: "That sign-in link expired or was already used. Try again.",
  google_not_allowed: "That Google account is not allowed to sign in here.",
  google_unverified: "That Google account's email is not verified.",
  google_failed: "Google sign-in did not work. Try again.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const next = safeNextPath(sp.next) ?? "/dashboard";
  if (await isOwnerPage()) redirect(next);
  const { google, ownerPassword } = env();
  const error = typeof sp.error === "string" ? (GOOGLE_ERRORS[sp.error] ?? null) : null;
  // Someone pressed Connect in the Spool app and landed on a site that isn't theirs.
  const fromApp = next.startsWith("/connect");
  const repo = fromApp ? await getRepoInfo() : null;
  return (
    <main className="center">
      <div className="panel card">
        <p className="wordmark" style={{ marginBottom: 14 }}>
          <SpoolMark size={18} />
          Spool
        </p>
        <h1>Sign in</h1>
        <p className="muted">Your recordings and who watched them.</p>
        {fromApp && (
          <div className="login-app-note small">
            <p>
              <b>Not your site?</b> This page is for the person who runs it. To share your own recordings as links,
              set up your own share site: it&apos;s free and takes about half an hour. Then type its address in the Spool
              app under Settings → Advanced.
            </p>
            <p>
              <a href={`${repo?.url ?? "https://github.com/mcvalosborne/spool"}/blob/main/docs/self-hosting.md`}>
                Set up your own share site →
              </a>
            </p>
            <p className="muted">Recording, editing and exporting work without one.</p>
          </div>
        )}
        <LoginForm next={next} google={!!google} password={ownerPassword.length > 0} error={error} />
      </div>
    </main>
  );
}
