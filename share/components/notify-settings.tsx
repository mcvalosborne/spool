"use client";

import { useState, type FormEvent } from "react";
import { sendJson } from "@/lib/client";

type Mode = "off" | "each" | "daily" | "weekly";
type Kind = "comment" | "finished" | "half";

export interface NotifyValue {
  email: string;
  mode: Mode;
  hour: number;
  weekday: number;
  timeZone: string;
  kinds: Kind[];
  /** A new address waiting for its confirmation code. */
  pendingEmail?: string | null;
}

const MODES: [Mode, string][] = [
  ["off", "Off"],
  ["each", "Each time"],
  ["daily", "Daily"],
  ["weekly", "Weekly"],
];
const KINDS: [Kind, string][] = [
  ["comment", "Comments"],
  ["finished", "Someone finishes a video"],
  ["half", "Someone watches half"],
];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;

function browserZone(fallback: string): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || fallback;
  } catch {
    return fallback;
  }
}

export function NotifySettingsForm({ value, canSend }: { value: NotifyValue; canSend: boolean }) {
  const [mode, setMode] = useState<Mode>(value.mode);
  const [kinds, setKinds] = useState<Kind[]>(value.kinds);
  const [hour, setHour] = useState(value.hour);
  const [weekday, setWeekday] = useState(value.weekday);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(value.mode !== "off" && !!value.email);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [zone] = useState(() => browserZone(value.timeZone));
  const [pending, setPending] = useState<string | null>(value.pendingEmail ?? null);
  const [code, setCode] = useState("");
  const [current, setCurrent] = useState(value.email);

  const toggle = (k: Kind) => {
    setSaved(false);
    setKinds((list) => (list.includes(k) ? list.filter((x) => x !== k) : [...list, k]));
  };

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email") ?? "").trim();
    if (mode !== "off" && !email) return setMessage({ ok: false, text: "Add the address to send to." });
    if (mode !== "off" && kinds.length === 0) return setMessage({ ok: false, text: "Tick at least one thing to hear about." });
    setBusy(true);
    setMessage(null);
    const res = await sendJson<{ needsCode: boolean; email: string }>("POST", "/api/owner/notify", {
      email,
      mode,
      hour,
      weekday,
      timeZone: zone,
      kinds,
    });
    setBusy(false);
    if (!res.ok) return setMessage({ ok: false, text: res.message });
    if (res.data.needsCode) {
      setPending(email);
      setSaved(false);
      setMessage({ ok: true, text: `We sent a 6-digit code to ${email}. Enter it below to start using that address.` });
      return;
    }
    setPending(null);
    setCurrent(res.data.email);
    setSaved(mode !== "off" && !!email);
    setMessage({ ok: true, text: "Saved." });
  }

  async function confirm() {
    if (!pending) return;
    setBusy(true);
    setMessage(null);
    const res = await sendJson("POST", "/api/owner/notify/verify", { email: pending, code });
    setBusy(false);
    if (!res.ok) return setMessage({ ok: false, text: res.message });
    setCurrent(pending);
    setPending(null);
    setCode("");
    setSaved(mode !== "off");
    setMessage({ ok: true, text: "Address confirmed. Notifications go there now." });
  }

  async function test() {
    setBusy(true);
    setMessage(null);
    const res = await sendJson<{ to: string }>("POST", "/api/owner/notify/test", {});
    setBusy(false);
    setMessage(res.ok ? { ok: true, text: `Test sent to ${res.data.to}.` } : { ok: false, text: res.message });
  }

  const summary = mode === "daily" || mode === "weekly";
  const when =
    mode === "weekly"
      ? `${DAYS[weekday]}s at ${hourLabel(hour)}`
      : mode === "daily"
        ? `every day at ${hourLabel(hour)}`
        : "";

  return (
    <form className="panel notify-form" onSubmit={save}>
      <p className="small muted">
        Hear about what viewers do. You see their email when the link asks for one.
      </p>
      <div className="row">
        <div className="seg" role="group" aria-label="How often">
          {MODES.map(([m, label]) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => {
                setMode(m);
                setSaved(false);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {summary && (
          <>
            {mode === "weekly" && (
              <select
                className="input notify-select"
                aria-label="Day"
                value={weekday}
                onChange={(e) => {
                  setWeekday(Number(e.target.value));
                  setSaved(false);
                }}
              >
                {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                  <option key={d} value={d}>
                    {DAYS[d]}
                  </option>
                ))}
              </select>
            )}
            <select
              className="input notify-select"
              aria-label="Time"
              value={hour}
              onChange={(e) => {
                setHour(Number(e.target.value));
                setSaved(false);
              }}
            >
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {hourLabel(h)}
                </option>
              ))}
            </select>
          </>
        )}
      </div>
      {mode !== "off" && (
        <fieldset className="notify-kinds">
          <legend className="small muted">Tell me about</legend>
          {KINDS.map(([k, label]) => (
            <label key={k} className="check">
              <input type="checkbox" checked={kinds.includes(k)} onChange={() => toggle(k)} />
              {label}
            </label>
          ))}
        </fieldset>
      )}
      <div className="row">
        <input
          name="email"
          type="email"
          className="input"
          aria-label="Send to"
          placeholder="you@example.com"
          autoComplete="email"
          defaultValue={value.email}
          onChange={() => setSaved(false)}
          style={{ maxWidth: 280 }}
        />
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Save
        </button>
        {saved && canSend && (
          <button type="button" className="btn" disabled={busy} onClick={() => void test()}>
            Send a test email
          </button>
        )}
        {message && (
          <p className={message.ok ? "ok-text" : "alert"} role="status">
            {message.text}
          </p>
        )}
      </div>
      {pending && (
        <div className="row notify-code">
          <input
            className="input"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="6-digit code"
            aria-label={`Code sent to ${pending}`}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            style={{ maxWidth: 160 }}
          />
          <button type="button" className="btn btn-primary" disabled={busy || code.length !== 6} onClick={() => void confirm()}>
            Confirm
          </button>
          <span className="small muted">
            Sent to {pending}.{current ? ` Until then, emails still go to ${current}.` : ""}
          </span>
        </div>
      )}
      {summary && (
        <p className="small muted">
          One email {when} ({zone.replace(/_/g, " ")} time), listing everything since the last one. Nothing to report means no email.
        </p>
      )}
      {mode === "each" && (
        <p className="small muted">
          One email per event, straight away. Past 12 in an hour, the rest wait for a summary the next day at {hourLabel(hour)}.
        </p>
      )}
      {!canSend && mode !== "off" && (
        <p className="alert small">
          Email isn&apos;t set up on this site yet (RESEND_API_KEY and EMAIL_FROM). Events are saved and will send once it is.
        </p>
      )}
    </form>
  );
}
