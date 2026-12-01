"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { sendJson } from "@/lib/client";
import type { ConnectRequest } from "@/lib/connect";

/** The Connect button on /connect. Approving hands the Mac a one-time code via spool://. */
export function ConnectApprove({ request }: { request: ConnectRequest }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "cancelled">("idle");
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);

  async function approve() {
    setState("busy");
    setError(null);
    const res = await sendJson<{ url: string }>("POST", "/api/owner/connect", request);
    if (!res.ok) {
      setState("idle");
      setError(res.message);
      return;
    }
    setLink(res.data.url);
    setState("done");
    window.location.href = res.data.url;
  }

  if (state === "done") {
    return (
      <div className="stack">
        <p className="connect-ok">Connected. You can go back to Spool.</p>
        <p className="small muted">
          Spool didn&apos;t open?{" "}
          <a href={link ?? "#"} className="link">
            Open Spool
          </a>
        </p>
      </div>
    );
  }
  if (state === "cancelled") {
    return <p className="muted">Cancelled. Nothing was connected. You can close this tab.</p>;
  }
  return (
    <div className="stack">
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="btn btn-primary" disabled={state === "busy"} onClick={approve}>
        {state === "busy" ? "Connecting" : "Connect"}
      </button>
      <button type="button" className="btn btn-quiet" onClick={() => setState("cancelled")}>
        Cancel
      </button>
    </div>
  );
}

/** Disconnect button in the dashboard's Connected Macs list. */
export function DisconnectButton({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-quiet btn-sm btn-danger"
      disabled={busy}
      aria-label={`Disconnect ${name}`}
      onClick={async () => {
        if (!window.confirm(`Disconnect ${name}? It will need to connect again to share.`)) return;
        setBusy(true);
        const res = await sendJson("DELETE", `/api/owner/devices/${encodeURIComponent(id)}`);
        setBusy(false);
        if (res.ok) router.refresh();
      }}
    >
      Disconnect
    </button>
  );
}
