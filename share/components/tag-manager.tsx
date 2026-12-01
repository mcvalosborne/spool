"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { sendJson } from "@/lib/client";

export interface TagRow {
  id: string;
  name: string;
  description: string;
  color: string;
  public: boolean;
  accepted: number;
  suggested: number;
  videos: number;
}

/** The owner's codebook: add, rename, recolour, describe, make public, delete. */
export function TagManager({ tags }: { tags: TagRow[] }) {
  const router = useRouter();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function call(method: "POST" | "PATCH" | "DELETE", url: string, body?: unknown) {
    setBusy(true);
    setMessage(null);
    const res = await sendJson(method, url, body);
    setBusy(false);
    if (!res.ok) setMessage({ ok: false, text: res.message });
    else router.refresh();
    return res.ok;
  }

  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("name") ?? "").trim();
    if (!name) return;
    if (await call("POST", "/api/owner/tags", { name, description: String(data.get("description") ?? "") })) form.reset();
  }

  return (
    <div className="panel tag-manager">
      {tags.length > 0 && (
        <ul className="tag-list">
          {tags.map((t) => (
            <li key={t.id}>
              <input
                type="color"
                className="tag-color"
                aria-label={`Colour for ${t.name}`}
                defaultValue={t.color}
                onBlur={(e) => e.target.value !== t.color && void call("PATCH", `/api/owner/tags/${t.id}`, { color: e.target.value })}
              />
              <div className="tag-text">
                <input
                  className="tag-name"
                  aria-label="Tag name"
                  defaultValue={t.name}
                  maxLength={40}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v && v !== t.name) void call("PATCH", `/api/owner/tags/${t.id}`, { name: v });
                  }}
                />
                <input
                  className="tag-desc"
                  aria-label={`What counts as ${t.name}`}
                  placeholder="What counts as this tag"
                  defaultValue={t.description}
                  maxLength={300}
                  onBlur={(e) => e.target.value !== t.description && void call("PATCH", `/api/owner/tags/${t.id}`, { description: e.target.value })}
                />
              </div>
              <span className="tag-count small muted num">
                {t.accepted} {t.accepted === 1 ? "moment" : "moments"}
                {t.suggested > 0 && <span className="tag-suggested"> · {t.suggested} to review</span>}
              </span>
              <label className="check small" title="Show this tag on public share pages and in their search data">
                <input
                  type="checkbox"
                  checked={t.public}
                  disabled={busy}
                  onChange={(e) => void call("PATCH", `/api/owner/tags/${t.id}`, { public: e.target.checked })}
                />
                Public
              </label>
              <button
                type="button"
                className="link-btn small"
                disabled={busy}
                onClick={() => {
                  const n = t.accepted + t.suggested;
                  if (n === 0 || window.confirm(`Delete "${t.name}" and its ${n} tagged ${n === 1 ? "moment" : "moments"}?`)) {
                    void call("DELETE", `/api/owner/tags/${t.id}`);
                  }
                }}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="tag-add" onSubmit={(e) => void add(e)}>
        <input className="input" name="name" placeholder="New tag, e.g. Pricing" maxLength={40} aria-label="New tag name" />
        <input
          className="input"
          name="description"
          placeholder="What counts, e.g. any mention of cost or plans"
          maxLength={300}
          aria-label="What counts as this tag"
        />
        <button type="submit" className="btn btn-sm" disabled={busy}>
          Add tag
        </button>
      </form>
      {message && (
        <p className={message.ok ? "ok-text small" : "alert small"} role="status">
          {message.text}
        </p>
      )}
      <p className="small muted tag-hint">
        Tags are private. Tick Public only for topic tags you&apos;re happy for anyone to see: they show on public videos and
        in their search data.
      </p>
    </div>
  );
}
