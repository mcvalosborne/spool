"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { TrashIcon } from "@/components/icons";
import { sendJson } from "@/lib/client";

export interface LinkSettingsValue {
  id: string;
  title: string;
  hasPassword: boolean;
  /** YYYY-MM-DD (UTC) or "" */
  expiresOn: string;
  requireEmail: boolean;
  allowComments: boolean;
  allowDownload: boolean;
  revoked: boolean;
  ctaLabel: string;
  ctaUrl: string;
}

export function LinkSettings({ value }: { value: LinkSettingsValue }) {
  const router = useRouter();
  const api = `/api/owner/videos/${value.id}`;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function patch(body: Record<string, unknown>, done: string) {
    setBusy(true);
    setMessage(null);
    const res = await sendJson("PATCH", api, body);
    setBusy(false);
    setMessage(
      res.ok ? { ok: true, text: done } : { ok: false, text: res.message },
    );
    if (res.ok) router.refresh();
    return res.ok;
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    const form = new FormData(formEl);
    const title = String(form.get("title") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const expiresOn = String(form.get("expiresOn") ?? "");
    const body: Record<string, unknown> = {
      requireEmail: form.get("requireEmail") === "on",
      allowComments: form.get("allowComments") === "on",
      allowDownload: form.get("allowDownload") === "on",
    };
    if (title && title !== value.title) body.title = title;
    const ctaLabel = String(form.get("ctaLabel") ?? "").trim();
    const ctaUrl = String(form.get("ctaUrl") ?? "").trim();
    if (ctaLabel !== value.ctaLabel) body.ctaLabel = ctaLabel;
    if (ctaUrl !== value.ctaUrl) body.ctaUrl = ctaUrl;
    if (password) body.password = password;
    // the link works through the end of the chosen day (UTC)
    if (expiresOn !== value.expiresOn)
      body.expiresAt = expiresOn ? `${expiresOn}T23:59:59Z` : null;
    if (await patch(body, "Saved.")) {
      const field = formEl.elements.namedItem("password");
      if (field instanceof HTMLInputElement) field.value = "";
    }
  }

  async function remove() {
    setBusy(true);
    setMessage(null);
    const res = await sendJson("DELETE", api);
    if (res.ok) {
      router.replace("/dashboard");
      router.refresh();
      return;
    }
    setBusy(false);
    setMessage({ ok: false, text: res.message });
  }

  return (
    <div className="panel panel-pad stack">
      <form className="stack" onSubmit={save}>
        <div className="field">
          <label htmlFor="ls-title">Title</label>
          <input
            id="ls-title"
            name="title"
            className="input"
            defaultValue={value.title}
            maxLength={200}
            required
          />
        </div>
        <div className="field">
          <label htmlFor="ls-password">
            {value.hasPassword
              ? "Password (set). Type a new one to change it"
              : "Password (optional)"}
          </label>
          <div className="row" style={{ flexWrap: "nowrap" }}>
            <input
              id="ls-password"
              name="password"
              type="text"
              className="input"
              autoComplete="off"
              maxLength={200}
              placeholder={value.hasPassword ? "Unchanged" : "None"}
            />
            {value.hasPassword && (
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() =>
                  void patch({ password: null }, "Password removed.")
                }
              >
                Clear
              </button>
            )}
          </div>
        </div>
        <div className="field">
          <label htmlFor="ls-expires">Expires on (optional)</label>
          <input
            id="ls-expires"
            name="expiresOn"
            type="date"
            className="input"
            defaultValue={value.expiresOn}
          />
        </div>
        <fieldset className="field cta-fields">
          <legend>Button under the video (optional)</legend>
          <p className="muted small">
            Shown below the player and when the video ends. Clicks are counted.
          </p>
          <div className="row" style={{ flexWrap: "nowrap" }}>
            <input
              name="ctaLabel"
              className="input"
              aria-label="Button label"
              placeholder="Book a call"
              maxLength={40}
              defaultValue={value.ctaLabel}
              style={{ maxWidth: 170 }}
            />
            <input
              name="ctaUrl"
              type="url"
              className="input"
              aria-label="Button link"
              placeholder="https://"
              maxLength={2000}
              defaultValue={value.ctaUrl}
            />
          </div>
        </fieldset>
        <label className="check">
          <input
            type="checkbox"
            name="requireEmail"
            defaultChecked={value.requireEmail}
          />
          Ask viewers for their email
        </label>
        <label className="check">
          <input
            type="checkbox"
            name="allowComments"
            defaultChecked={value.allowComments}
          />
          Allow comments
        </label>
        <label className="check">
          <input
            type="checkbox"
            name="allowDownload"
            defaultChecked={value.allowDownload}
          />
          Allow download
        </label>
        <div className="row">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Save settings
          </button>
          {message && (
            <p className={message.ok ? "ok-text" : "alert"} role="status">
              {message.text}
            </p>
          )}
        </div>
      </form>

      <hr className="divider" />

      <div className="row spread">
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() =>
            void patch(
              { revoked: !value.revoked },
              value.revoked ? "Link is back on." : "Link is off.",
            )
          }
        >
          {value.revoked ? "Turn this link back on" : "Turn this link off"}
        </button>
        {confirmDelete ? (
          <span className="row">
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy}
              onClick={() => void remove()}
            >
              <TrashIcon />
              Delete for good
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              disabled={busy}
              onClick={() => setConfirmDelete(false)}
            >
              Cancel
            </button>
          </span>
        ) : (
          <button
            type="button"
            className="btn btn-quiet btn-danger"
            disabled={busy}
            onClick={() => setConfirmDelete(true)}
          >
            <TrashIcon />
            Delete video
          </button>
        )}
      </div>
      {confirmDelete && (
        <p className="muted small" role="status">
          This removes the video file, its comments and its viewing data. It
          cannot be undone.
        </p>
      )}
    </div>
  );
}
