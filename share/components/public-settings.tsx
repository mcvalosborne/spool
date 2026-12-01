"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { sendJson } from "@/lib/client";

export interface PublicSettingsValue {
  id: string;
  public: boolean;
  description: string;
  /** The link is open and ungated, so it can be public and embedded. */
  embeddable: boolean;
  hasTranscript: boolean;
}

/** Public switch, search description and embed code for one video. */
export function PublicSettings({ value }: { value: PublicSettingsValue }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [description, setDescription] = useState(value.description);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(
    null,
  );

  async function patch(body: Record<string, unknown>, done: string) {
    setBusy(true);
    setMessage(null);
    const res = await sendJson("PATCH", `/api/owner/videos/${value.id}`, body);
    setBusy(false);
    setMessage(
      res.ok ? { ok: true, text: done } : { ok: false, text: res.message },
    );
    if (res.ok) router.refresh();
  }

  async function copy(kind: "full" | "iframe") {
    setMessage(null);
    const res = await sendJson<{ full: string; iframe: string }>(
      "GET",
      `/api/owner/videos/${value.id}/embed`,
    );
    if (!res.ok) return setMessage({ ok: false, text: res.message });
    try {
      await navigator.clipboard.writeText(res.data[kind]);
      setMessage({
        ok: true,
        text:
          kind === "full"
            ? "Embed code with transcript copied."
            : "Player code copied.",
      });
    } catch {
      setMessage({
        ok: false,
        text: "Couldn't reach the clipboard. Try again.",
      });
    }
  }

  const live = value.public && value.embeddable;

  return (
    <div className="panel panel-pad stack public-settings">
      <label className="check">
        <input
          type="checkbox"
          checked={value.public}
          disabled={busy}
          onChange={(e) =>
            void patch(
              { public: e.target.checked },
              e.target.checked
                ? "Public. Search engines can find it."
                : "Back to a private link.",
            )
          }
        />
        Public: let search engines and AI tools find this video
      </label>
      <p className="muted small">
        {live
          ? "The page shows the transcript, is listed in your sitemap and can appear in search results."
          : value.public
            ? "Public is on, but it won't show in search while the link is off, expired, or has a password or email gate."
            : "Off: only people with the link can watch, and search engines are told to skip the page."}
        {value.public &&
          !value.hasTranscript &&
          " There's no transcript yet, so only the title and description are indexed."}
      </p>

      {value.public && (
        <div className="field">
          <label htmlFor="ps-desc">
            Description for search results (optional)
          </label>
          <div className="row" style={{ flexWrap: "nowrap" }}>
            <input
              id="ps-desc"
              className="input"
              maxLength={300}
              placeholder="One or two sentences. Left empty, the start of the transcript is used."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            <button
              type="button"
              className="btn"
              disabled={busy || description.trim() === value.description}
              onClick={() =>
                void patch(
                  { description: description.trim() },
                  "Description saved.",
                )
              }
            >
              Save
            </button>
          </div>
        </div>
      )}

      <div className="field">
        <span className="label-text">Put it on your site</span>
        {value.embeddable ? (
          <div className="row">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void copy("full")}
            >
              Copy embed code
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => void copy("iframe")}
            >
              Player only
            </button>
          </div>
        ) : (
          <p className="muted small">
            Embedding needs an open link with no password or email gate.
          </p>
        )}
        <p className="muted small">
          The embed code adds the player, the transcript and search data to your
          own page, so your site gets the search traffic. Views from embeds show
          up here like any other.
        </p>
      </div>

      {message && (
        <p className={message.ok ? "ok-text" : "alert"} role="status">
          {message.text}
        </p>
      )}
    </div>
  );
}
