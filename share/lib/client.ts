/** Browser-side helper for the app's own JSON endpoints. Never throws; returns the error message to show. */
export async function sendJson<T = unknown>(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  url: string,
  body?: unknown,
): Promise<
  { ok: true; data: T } | { ok: false; status: number; message: string }
> {
  try {
    const res = await fetch(url, {
      method,
      credentials: "same-origin",
      headers:
        body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await res.json().catch(() => null)) as
      (T & { message?: string; error?: string }) | null;
    if (res.ok && data) return { ok: true, data };
    const message =
      data?.message ??
      (data?.error === "invalid_input"
        ? "Check the fields and try again."
        : "Something went wrong. Try again.");
    return { ok: false, status: res.status, message };
  } catch {
    return {
      ok: false,
      status: 0,
      message: "Could not reach the server. Check your connection.",
    };
  }
}
