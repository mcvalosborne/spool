"use client";

import { useState } from "react";
import { sendJson } from "@/lib/client";

/** Allow / Cancel on /oauth/authorize. Allowing sends the app back with a one-time code. */
export function OAuthApprove({ params, denyUrl }: { params: Record<string, string>; denyUrl: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function allow() {
    setBusy(true);
    setError(null);
    const res = await sendJson<{ url: string }>("POST", "/api/owner/oauth", params);
    if (!res.ok) {
      setBusy(false);
      setError(res.message);
      return;
    }
    window.location.href = res.data.url;
  }

  return (
    <div className="stack">
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="btn btn-primary" disabled={busy} onClick={allow}>
        {busy ? "Connecting" : "Allow"}
      </button>
      <a className="btn btn-quiet" href={denyUrl}>
        Cancel
      </a>
    </div>
  );
}
