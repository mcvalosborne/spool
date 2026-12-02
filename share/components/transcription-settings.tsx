"use client";

import { useState } from "react";
import { sendJson } from "@/lib/client";

type Transcriber = "assemblyai" | "openai";

export interface TranscriptionValue {
  provider: Transcriber;
  region: "us" | "eu";
  hasKey: boolean;
  keyHint: string;
  auto: boolean;
}

const LABEL: Record<Transcriber, string> = { assemblyai: "AssemblyAI", openai: "OpenAI" };
const PLACEHOLDER: Record<Transcriber, string> = { assemblyai: "Your AssemblyAI API key", openai: "sk-…" };

/** The key the share site uses to make transcripts for videos that arrive without one. */
export function TranscriptionSettingsForm({ value }: { value: TranscriptionValue }) {
  const [v, setV] = useState(value);
  const [provider, setProvider] = useState<Transcriber>(value.provider);
  const [region, setRegion] = useState(value.region);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(patch: Record<string, unknown>, done: string) {
    setBusy(true);
    setMessage(null);
    const res = await sendJson<TranscriptionValue>("POST", "/api/owner/transcription", patch);
    setBusy(false);
    if (!res.ok) return setMessage({ ok: false, text: res.message });
    setV(res.data);
    setProvider(res.data.provider);
    setRegion(res.data.region);
    setKey("");
    setMessage({ ok: true, text: done });
  }

  const switching = provider !== v.provider;
  const dirty = switching || region !== v.region || key.trim() !== "";

  return (
    <div className="panel brand-form ai-form">
      <div className="fields">
        <label className="field-row">
          <span>Service</span>
          <select
            className="input"
            value={provider}
            onChange={(e) => {
              setProvider(e.target.value as Transcriber);
              setMessage(null);
            }}
          >
            {(Object.keys(LABEL) as Transcriber[]).map((p) => (
              <option key={p} value={p}>
                {LABEL[p]}
              </option>
            ))}
          </select>
        </label>

        {provider === "assemblyai" && (
          <label className="field-row">
            <span>Region</span>
            <select className="input" value={region} onChange={(e) => setRegion(e.target.value as "us" | "eu")}>
              <option value="us">United States</option>
              <option value="eu">European Union</option>
            </select>
          </label>
        )}

        <label className="field-row">
          <span>API key</span>
          <input
            className="input"
            type="password"
            autoComplete="off"
            value={key}
            placeholder={v.hasKey && !switching ? `Saved key ending ${v.keyHint}` : PLACEHOLDER[provider]}
            onChange={(e) => setKey(e.target.value)}
          />
        </label>
      </div>

      <label className="check small brand-redirect">
        <input
          type="checkbox"
          checked={v.auto}
          disabled={busy || !v.hasKey}
          onChange={(e) =>
            void save({ auto: e.target.checked }, e.target.checked ? "Browser recordings will be transcribed." : "Automatic transcripts off.")
          }
        />
        Make a transcript for each browser recording as it uploads
      </label>

      <p className="small muted ai-note">
        {provider === "assemblyai"
          ? "AssemblyAI fetches the video from a private link that expires after a few hours, so long videos work. "
          : "OpenAI takes files up to 25 MB, about a few minutes of screen video. Use AssemblyAI for longer ones. "}
        It bills your account with {LABEL[provider]}. Recordings from Spool for Mac don&apos;t need this: your Mac makes
        their transcripts for free. The key is stored encrypted and never shown again.
      </p>

      <div className="form-foot">
        {v.hasKey && !switching && (
          <button type="button" className="link-btn small" disabled={busy} onClick={() => void save({ apiKey: "" }, "Key removed.")}>
            Remove key
          </button>
        )}
        <span className="grow" />
        {message && (
          <p className={message.ok ? "ok-text small" : "alert small"} role="status">
            {message.text}
          </p>
        )}
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={busy || !dirty || (switching && !key.trim())}
          onClick={() =>
            void save(
              { provider, ...(provider === "assemblyai" ? { region } : {}), ...(key.trim() ? { apiKey: key.trim() } : {}) },
              key.trim() ? "Key saved." : "Saved.",
            )
          }
        >
          Save
        </button>
      </div>
    </div>
  );
}
