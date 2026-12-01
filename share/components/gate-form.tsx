"use client";

import { useState, type FormEvent } from "react";
import { sendJson } from "@/lib/client";

type UnlockReply = {
  ok: boolean;
  needsCode?: boolean;
  /** only from a local dev server, which does not send email */
  devCode?: string;
};

export function GateForm({
  id,
  needsPassword,
  needsEmail,
  intro,
}: {
  id: string;
  /** shown above the first step only */
  intro: string;
  needsPassword: boolean;
  needsEmail: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** set once the server has emailed a code; holds what step 1 was sent with */
  const [pending, setPending] = useState<{
    email: string;
    password: string;
    devCode?: string;
  } | null>(null);

  const credentials = (email: string, password: string) => ({
    ...(needsPassword ? { password } : {}),
    ...(needsEmail ? { email } : {}),
  });

  async function request(email: string, password: string, resend: boolean) {
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await sendJson<UnlockReply>(
      "POST",
      `/api/v/${id}/unlock`,
      credentials(email, password),
    );
    if (res.ok && res.data.ok) {
      window.location.reload();
      return;
    }
    setBusy(false);
    if (res.ok && res.data.needsCode) {
      setPending({ email, password, devCode: res.data.devCode });
      if (resend)
        setNotice("A new code is on its way. The old one no longer works.");
      return;
    }
    if (res.ok) setError("Something went wrong. Try again.");
    else
      setError(
        res.status === 400 ? "Enter a valid email address." : res.message,
      );
  }

  function submitDetails(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void request(
      String(form.get("email") ?? "").trim(),
      String(form.get("password") ?? ""),
      false,
    );
  }

  async function submitCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!pending) return;
    const code = String(
      new FormData(e.currentTarget).get("code") ?? "",
    ).replace(/\D/g, "");
    if (code.length !== 6) {
      setError("Enter the 6-digit code from the email.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await sendJson<UnlockReply>("POST", `/api/v/${id}/unlock`, {
      ...credentials(pending.email, pending.password),
      code,
    });
    if (res.ok && res.data.ok) {
      window.location.reload();
      return;
    }
    setBusy(false);
    setError(res.ok ? "Something went wrong. Try again." : res.message);
  }

  if (pending) {
    return (
      <>
        <p className="gate-sent">
          We sent a 6-digit code to <strong>{pending.email}</strong>. It is
          valid for 10 minutes.
        </p>
        {pending.devCode ? (
          <p className="gate-sent">
            Local test site: no email is sent. Your code is{" "}
            <strong>{pending.devCode}</strong>.
          </p>
        ) : null}
        <form key="code" className="stack" onSubmit={submitCode}>
          <div className="field">
            <label htmlFor="gate-code">Code</label>
            <input
              id="gate-code"
              name="code"
              type="text"
              className="input input-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              autoFocus
            />
          </div>
          {error && (
            <p className="alert" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="muted small" role="status">
              {notice}
            </p>
          )}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Checking" : "Watch"}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void request(pending.email, pending.password, true)}
          >
            Send a new code
          </button>
          <button
            type="button"
            className="btn btn-quiet"
            disabled={busy}
            onClick={() => {
              setPending(null);
              setError(null);
              setNotice(null);
            }}
          >
            Use a different email
          </button>
        </form>
      </>
    );
  }

  return (
    <>
      <p className="muted">{intro}</p>
      <form key="details" className="stack" onSubmit={submitDetails}>
      {needsEmail && (
        <div className="field">
          <label htmlFor="gate-email">Your email</label>
          <input
            id="gate-email"
            name="email"
            type="email"
            className="input"
            autoComplete="email"
            required
            maxLength={254}
          />
        </div>
      )}
      {needsPassword && (
        <div className="field">
          <label htmlFor="gate-password">Password</label>
          <input
            id="gate-password"
            name="password"
            type="password"
            className="input"
            autoComplete="off"
            required
            maxLength={200}
          />
        </div>
      )}
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {busy ? "Checking" : "Watch"}
      </button>
    </form>
    </>
  );
}
