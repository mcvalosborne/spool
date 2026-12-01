"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CheckIcon, CopyIcon, TrashIcon } from "@/components/icons";
import { sendJson } from "@/lib/client";

export function LogoutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-quiet btn-sm"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await sendJson("POST", "/api/owner/logout");
        router.replace("/login");
        router.refresh();
      }}
    >
      Sign out
    </button>
  );
}

export function CopyButton({
  text,
  label = "Copy link",
}: {
  text: string;
  label?: string;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <button
      type="button"
      className="btn btn-sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setState("copied");
        } catch {
          setState("failed");
        }
        window.setTimeout(() => setState("idle"), 2000);
      }}
    >
      {state === "copied" ? <CheckIcon /> : <CopyIcon />}
      <span aria-live="polite">
        {state === "copied"
          ? "Copied"
          : state === "failed"
            ? "Copy failed"
            : label}
      </span>
    </button>
  );
}

export function DeleteCommentButton({
  videoId,
  commentId,
  who,
}: {
  videoId: string;
  commentId: string;
  who: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-quiet btn-sm btn-danger"
      disabled={busy}
      aria-label={`Delete comment by ${who}`}
      onClick={async () => {
        setBusy(true);
        const res = await sendJson(
          "DELETE",
          `/api/owner/videos/${videoId}/comments/${commentId}`,
        );
        setBusy(false);
        setFailed(!res.ok);
        if (res.ok) router.refresh();
      }}
    >
      <TrashIcon />
      {failed ? "Retry" : "Delete"}
    </button>
  );
}
