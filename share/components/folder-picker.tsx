"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { sendJson } from "@/lib/client";

const NEW = "__new__";

/** Move one video into a folder, take it out of folders, or make a new folder for it. */
export function FolderPicker({ id, folder, folders }: { id: string; folder: string | null; folders: string[] }) {
  const router = useRouter();
  const [value, setValue] = useState(folder ?? "");
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function move(to: string) {
    setBusy(true);
    setError(null);
    const res = await sendJson("PATCH", `/api/owner/videos/${id}`, { folder: to });
    setBusy(false);
    if (!res.ok) return setError(res.message);
    setValue(to);
    setNaming(false);
    setName("");
    router.refresh();
  }

  if (naming) {
    return (
      <form
        className="row folder-picker"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void move(name.trim());
        }}
      >
        <input
          className="input"
          autoFocus
          maxLength={80}
          placeholder="Folder name"
          aria-label="New folder name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" className="btn btn-sm" disabled={busy || !name.trim()}>
          Move
        </button>
        <button type="button" className="link-btn small" onClick={() => setNaming(false)}>
          Cancel
        </button>
      </form>
    );
  }

  return (
    <span className="folder-picker">
      <select
        className="input"
        aria-label="Folder"
        value={value}
        disabled={busy}
        onChange={(e) => {
          if (e.target.value === NEW) return setNaming(true);
          void move(e.target.value);
        }}
      >
        <option value="">No folder</option>
        {folders.map((f) => (
          <option key={f} value={f}>
            {f}
          </option>
        ))}
        <option value={NEW}>New folder…</option>
      </select>
      {error && <span className="alert small">{error}</span>}
    </span>
  );
}
