"use client";

import { useState } from "react";
import { sendJson } from "@/lib/client";

type Provider = "anthropic" | "openai" | "xai" | "google";

export interface AiValue {
  provider: Provider;
  model: string;
  hasKey: boolean;
  keyHint: string;
  autoTag: boolean;
  capUsd: number | null;
  capTokens: number | null;
}

export interface AiUsage {
  monthRuns: number;
  monthTokens: number;
  monthCost: number;
  monthUnpriced: number;
  perHour: number | null;
  hoursMeasured: number;
  lastRun: { model: string; inputTokens: number; outputTokens: number; cost: number | null; at: string } | null;
}

const money = (n: number) => (n < 0.1 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`);
const tokens = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

const LABEL: Record<Provider, string> = {
  anthropic: "Anthropic (Claude)",
  openai: "OpenAI",
  xai: "xAI (Grok)",
  google: "Google (Gemini)",
};

const KEY_PLACEHOLDER: Record<Provider, string> = {
  anthropic: "sk-ant-…",
  openai: "sk-…",
  xai: "xai-…",
  google: "AIza…",
};

/** Bring-your-own-key AI tagging: provider, model, key, and whether new videos get tagged. */
export function AiSettingsForm({
  value,
  claudeModels,
  estimates,
  usage,
}: {
  value: AiValue;
  claudeModels: readonly string[];
  /** Estimated dollars per hour of video, by Claude model. */
  estimates: Record<string, number>;
  usage: AiUsage;
}) {
  const [v, setV] = useState<AiValue>(value);
  const [provider, setProvider] = useState<Provider>(value.provider);
  const [model, setModel] = useState(value.model);
  const [key, setKey] = useState("");
  const [cap, setCap] = useState(
    value.provider === "anthropic"
      ? value.capUsd === null ? "" : String(value.capUsd)
      : value.capTokens === null ? "" : String(value.capTokens),
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(patch: Record<string, unknown>, done: string) {
    setBusy(true);
    setMessage(null);
    const res = await sendJson<AiValue>("POST", "/api/owner/ai", patch);
    setBusy(false);
    if (!res.ok) return setMessage({ ok: false, text: res.message });
    setV(res.data);
    setProvider(res.data.provider);
    setModel(res.data.model);
    setKey("");
    setMessage({ ok: true, text: done });
  }

  async function test() {
    setBusy(true);
    setMessage({ ok: true, text: "Checking…" });
    const res = await sendJson<{ message: string }>("POST", "/api/owner/ai/test", {});
    setBusy(false);
    setMessage(res.ok ? { ok: true, text: res.data.message } : { ok: false, text: res.message });
  }

  const switching = provider !== v.provider;
  const dirty = switching || model !== v.model || key.trim() !== "";

  return (
    <div className="panel brand-form ai-form">
      <div className="fields">
        <label className="field-row">
          <span>Provider</span>
          <select
            className="input"
            value={provider}
            onChange={(e) => {
              const p = e.target.value as Provider;
              setProvider(p);
              setModel(p === "anthropic" ? claudeModels[0]! : "");
              setMessage(null);
            }}
          >
            {(Object.keys(LABEL) as Provider[]).map((p) => (
              <option key={p} value={p}>
                {LABEL[p]}
              </option>
            ))}
          </select>
        </label>

        <label className="field-row">
          <span>Model</span>
          {provider === "anthropic" ? (
            <select className="input" value={model} onChange={(e) => setModel(e.target.value)}>
              {claudeModels.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          ) : (
            <input
              className="input"
              value={model}
              placeholder="Model name from your provider's docs"
              maxLength={100}
              onChange={(e) => setModel(e.target.value.trim())}
            />
          )}
        </label>

        <label className="field-row">
          <span>API key</span>
          <input
            className="input"
            type="password"
            autoComplete="off"
            value={key}
            placeholder={v.hasKey && !switching ? `Saved key ending ${v.keyHint}` : KEY_PLACEHOLDER[provider]}
            onChange={(e) => setKey(e.target.value)}
          />
        </label>
      </div>

      <label className="check small brand-redirect">
        <input
          type="checkbox"
          checked={v.autoTag}
          disabled={busy || !v.hasKey}
          onChange={(e) =>
            void save({ autoTag: e.target.checked }, e.target.checked ? "New videos will be tagged." : "Automatic tagging off.")
          }
        />
        Tag new videos automatically when their transcript arrives
      </label>

      {provider === "anthropic" && estimates[model] ? (
        <p className="small ai-estimate">
          {usage.perHour !== null && v.provider === "anthropic" ? (
            <>
              Measured on your videos: about <b>{money(usage.perHour)}</b> per hour of video
              {" "}({usage.hoursMeasured.toFixed(1)} hours tagged so far). 10 hours for about {money(usage.perHour * 10)}.
            </>
          ) : (
            <>
              On {model}, an hour of demos costs about <b>{money(estimates[model]!)}</b> to tag and analyse; 10 hours for
              about {money(estimates[model]! * 10)}.
            </>
          )}
        </p>
      ) : provider !== "anthropic" ? (
        <p className="small muted ai-estimate">
          An hour of video is about 25,000 tokens (20,000 in, 5,000 out). Check your provider&apos;s prices for that
          model.
        </p>
      ) : null}

      <div className="field-row ai-cap">
        <span>Monthly limit</span>
        <div className="row" style={{ flexWrap: "nowrap" }}>
          {provider === "anthropic" && <span className="muted">$</span>}
          <input
            className="input"
            inputMode="decimal"
            value={cap}
            placeholder="No limit"
            onChange={(e) => setCap(e.target.value.replace(provider === "anthropic" ? /[^\d.]/g : /\D/g, ""))}
            style={{ maxWidth: 140 }}
            aria-label={provider === "anthropic" ? "Monthly limit in dollars" : "Monthly limit in tokens"}
          />
          {provider !== "anthropic" && <span className="small muted">tokens</span>}
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy || switching}
            onClick={() => {
              const n = cap.trim() === "" ? null : Number(cap);
              if (n !== null && !Number.isFinite(n)) return setMessage({ ok: false, text: "That limit isn't a number." });
              void save(provider === "anthropic" ? { capUsd: n } : { capTokens: n === null ? null : Math.round(n) }, n === null ? "No monthly limit." : "Limit saved.");
            }}
          >
            Set
          </button>
        </div>
      </div>

      <p className="small muted ai-usage">
        This month: {usage.monthRuns} {usage.monthRuns === 1 ? "run" : "runs"}, {tokens(usage.monthTokens)} tokens
        {usage.monthCost > 0 && `, about ${money(usage.monthCost)}`}
        {usage.monthUnpriced > 0 && ` (${usage.monthUnpriced} on a provider whose prices Spool doesn't know)`}.
        {usage.lastRun &&
          ` Last run: ${tokens(usage.lastRun.inputTokens)} in, ${tokens(usage.lastRun.outputTokens)} out on ${usage.lastRun.model}${usage.lastRun.cost !== null ? `, ${money(usage.lastRun.cost)}` : ""}.`}{" "}
        Tagging stops for the month at your limit. Set a spend limit with your provider too.
      </p>

      <p className="small muted ai-note">
        When tagging runs, the transcript, chapter titles and your tag names go to {LABEL[provider]} using your key, and
        it bills your account. Results arrive as suggestions for you to accept. The key is stored encrypted and never shown
        again.
      </p>

      <div className="form-foot">
        {v.hasKey && !switching && (
          <>
            <button type="button" className="link-btn small" disabled={busy} onClick={() => void test()}>
              Test
            </button>
            <button type="button" className="link-btn small" disabled={busy} onClick={() => void save({ apiKey: "", autoTag: false }, "Key removed.")}>
              Remove key
            </button>
          </>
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
              { ...(switching ? { provider } : {}), model, ...(key.trim() ? { apiKey: key.trim() } : {}) },
              "Saved.",
            )
          }
        >
          Save
        </button>
      </div>
    </div>
  );
}
