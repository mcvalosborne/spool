"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { sendJson } from "@/lib/client";

export interface ProposalRow {
  id: string;
  name: string;
  description: string;
  videos: Array<{ id: string; title: string }>;
  source: "ai" | "mac";
}

/** Tags an AI proposed from transcripts: add one to your tags or dismiss it. */
export function ProposalPanel({ proposals, aiReady }: { proposals: ProposalRow[]; aiReady: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function act(id: string, action: "add" | "dismiss") {
    setBusy(id);
    setMessage(null);
    const res = await sendJson<{ tagging?: boolean }>("POST", `/api/owner/proposals/${id}`, { action });
    setBusy(null);
    if (!res.ok) return setMessage({ ok: false, text: res.message });
    if (action === "add" && res.data.tagging) {
      setMessage({ ok: true, text: "Added. Tagging those videos now; suggestions appear on each video in a minute." });
    }
    router.refresh();
  }

  async function themes() {
    setBusy("themes");
    setMessage({ ok: true, text: "Reading your latest transcripts. This can take a minute." });
    const res = await sendJson<{ proposed: number; videos: number }>("POST", "/api/owner/themes", {});
    setBusy(null);
    if (!res.ok) return setMessage({ ok: false, text: res.message });
    setMessage({
      ok: true,
      text: res.data.proposed
        ? `Done: ${res.data.proposed} new suggested ${res.data.proposed === 1 ? "tag" : "tags"} from ${res.data.videos} videos.`
        : `Done. Nothing new across ${res.data.videos} videos.`,
    });
    router.refresh();
  }

  return (
    <section className="section" aria-labelledby="proposals-h">
      <div className="section-head">
        <h2 id="proposals-h">Suggested tags</h2>
        {aiReady ? (
          <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => void themes()}>
            {busy === "themes" ? "Finding themes…" : "Find themes across videos"}
          </button>
        ) : (
          <Link href="/dashboard/settings#ai" className="small muted">
            Find themes with your AI key
          </Link>
        )}
      </div>
      {message && (
        <p className={message.ok ? "small muted" : "alert small"} role="status">
          {message.text}
        </p>
      )}
      {proposals.length === 0 ? (
        <div className="panel empty">
          <p className="small">
            No suggestions yet. They appear here as your videos get transcripts: from Spool on your Mac (with Apple
            Intelligence), from your own AI key, or with &ldquo;Find themes&rdquo;.
          </p>
        </div>
      ) : (
        <ul className="panel moment-list proposal-list">
          {proposals.map((p) => (
            <li key={p.id}>
              <span className="proposal-count num" title="Videos it came up in">
                {p.videos.length || "–"}
              </span>
              <div>
                <p className="moment-quote">
                  <b>{p.name}</b>
                  {p.description && <span className="muted"> · {p.description}</span>}
                </p>
                <p className="small muted">
                  {p.videos.length > 0 && (
                    <>
                      In{" "}
                      {p.videos.slice(0, 3).map((v, i) => (
                        <span key={v.id}>
                          {i > 0 && ", "}
                          <Link href={`/dashboard/${v.id}`}>{v.title}</Link>
                        </span>
                      ))}
                      {p.videos.length > 3 && ` and ${p.videos.length - 3} more`}
                      {" · "}
                    </>
                  )}
                  {p.source === "mac" ? "suggested on your Mac" : "suggested by AI"}
                </p>
              </div>
              <div className="row moment-actions">
                <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => void act(p.id, "add")}>
                  Add tag
                </button>
                <button type="button" className="link-btn small" disabled={busy !== null} onClick={() => void act(p.id, "dismiss")}>
                  Dismiss
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
