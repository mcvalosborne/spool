"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { sendJson } from "@/lib/client";

export function LoginForm({
  next = "/dashboard",
  google = false,
  password = true,
  error: initialError = null,
}: {
  next?: string;
  /** Show "Sign in with Google" (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and OWNER_GOOGLE_EMAILS set). */
  google?: boolean;
  /** Show the owner password form (OWNER_PASSWORD set). */
  password?: boolean;
  error?: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(initialError);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const typed = String(
      new FormData(e.currentTarget).get("password") ?? "",
    );
    setBusy(true);
    setError(null);
    const res = await sendJson("POST", "/api/owner/login", { password: typed });
    if (res.ok) {
      router.replace(next);
      router.refresh();
      return;
    }
    setBusy(false);
    setError(res.message);
  }

  const googleHref = `/api/owner/google/start?${new URLSearchParams({ next }).toString()}`;

  return (
    <div className="stack">
      {google && (
        <a href={googleHref} className={password ? "btn" : "btn btn-primary"}>
          Sign in with Google
        </a>
      )}
      {google && password && <hr className="divider" />}
      {password && (
        <form className="stack" onSubmit={submit}>
          <div className="field">
            <label htmlFor="owner-password">Owner password</label>
            <input
              id="owner-password"
              name="password"
              type="password"
              className="input"
              autoComplete="current-password"
              required
              maxLength={500}
            />
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Signing in" : "Sign in"}
          </button>
        </form>
      )}
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
