"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type DragEvent, type ReactNode } from "react";
import { FilmIcon, FolderIcon, PencilIcon, PlusIcon, TrashIcon } from "@/components/icons";
import { sendJson } from "@/lib/client";

/** Drag payload type for a library video. */
export const VIDEO_DRAG = "application/x-spool-video";
/** `?folder=` value for videos that aren't in any folder. */
export const NO_FOLDER = "-";

const folderHref = (name: string) => `/dashboard?folder=${encodeURIComponent(name)}`;

/**
 * The library's folder list: All, No folder and each folder, each one a drop target for videos
 * dragged from the list. Make, rename and delete folders here.
 */
export function FolderSidebar({
  folders,
  total,
  unfiled,
  current,
}: {
  folders: Array<{ name: string; count: number }>;
  total: number;
  unfiled: number;
  /** Folder name, NO_FOLDER, or null for All. */
  current: string | null;
}) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(call: Promise<{ ok: true } | { ok: false; message: string }>, then?: () => void) {
    setBusy(true);
    setError(null);
    const res = await call;
    setBusy(false);
    if (!res.ok) return setError(res.message);
    then?.();
    router.refresh();
  }

  function create() {
    const n = name.trim();
    if (!n) return;
    void run(sendJson("POST", "/api/owner/folders", { name: n }), () => {
      setCreating(false);
      setName("");
      router.push(folderHref(n));
    });
  }

  function rename(from: string) {
    const to = name.trim();
    if (!to || to === from) return setRenaming(null);
    void run(sendJson("PATCH", "/api/owner/folders", { from, to }), () => {
      setRenaming(null);
      setName("");
      if (current === from) router.replace(folderHref(to));
    });
  }

  function remove(folder: string, count: number) {
    const what = count === 0 ? "" : ` Its ${count === 1 ? "recording stays" : `${count} recordings stay`} in your library.`;
    if (!window.confirm(`Delete the folder "${folder}"?${what}`)) return;
    void run(sendJson("DELETE", "/api/owner/folders", { name: folder }), () => {
      if (current === folder) router.replace("/dashboard");
    });
  }

  return (
    <nav className="folder-side" aria-label="Folders">
      <DropRow href="/dashboard" on={current === null} count={total} icon={<FilmIcon size={15} />} label="All recordings" />
      <DropRow
        href={`/dashboard?folder=${NO_FOLDER}`}
        on={current === NO_FOLDER}
        count={unfiled}
        icon={<FilmIcon size={15} />}
        label="No folder"
        target=""
        onMoved={() => router.refresh()}
        onError={setError}
      />

      <div className="folder-side-head">
        <span>Folders</span>
        <button
          type="button"
          className="icon-btn"
          aria-label="New folder"
          title="New folder"
          onClick={() => {
            setCreating(true);
            setRenaming(null);
            setName("");
          }}
        >
          <PlusIcon size={15} />
        </button>
      </div>

      {creating && (
        <NameForm
          value={name}
          onChange={setName}
          busy={busy}
          label="New folder name"
          onSubmit={create}
          onCancel={() => setCreating(false)}
        />
      )}

      {folders.length === 0 && !creating && (
        <p className="folder-side-empty small muted">
          Make a folder, then drag recordings onto it.
        </p>
      )}

      {folders.map((f) =>
        renaming === f.name ? (
          <NameForm
            key={f.name}
            value={name}
            onChange={setName}
            busy={busy}
            label={`New name for ${f.name}`}
            onSubmit={() => rename(f.name)}
            onCancel={() => setRenaming(null)}
          />
        ) : (
          <div key={f.name} className="folder-side-item">
            <DropRow
              href={folderHref(f.name)}
              on={current === f.name}
              count={f.count}
              icon={<FolderIcon size={15} />}
              label={f.name}
              target={f.name}
              onMoved={() => router.refresh()}
              onError={setError}
            />
            <span className="folder-side-actions">
              <button
                type="button"
                className="icon-btn"
                aria-label={`Rename ${f.name}`}
                title="Rename"
                onClick={() => {
                  setRenaming(f.name);
                  setCreating(false);
                  setName(f.name);
                }}
              >
                <PencilIcon size={13} />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Delete ${f.name}`}
                title="Delete folder"
                onClick={() => remove(f.name, f.count)}
              >
                <TrashIcon size={13} />
              </button>
            </span>
          </div>
        ),
      )}

      {error && (
        <p className="alert small" role="alert">
          {error}
        </p>
      )}
    </nav>
  );
}

/** One sidebar link. With `target` set it also accepts dropped videos: a folder name, or "" for No folder. */
function DropRow({
  href,
  on,
  count,
  icon,
  label,
  target,
  onMoved,
  onError,
}: {
  href: string;
  on: boolean;
  count: number;
  icon: ReactNode;
  label: string;
  target?: string;
  onMoved?: () => void;
  onError?: (message: string) => void;
}) {
  const [over, setOver] = useState(false);
  const droppable = target !== undefined;

  const accepts = (e: DragEvent) => droppable && e.dataTransfer.types.includes(VIDEO_DRAG);

  return (
    <Link
      href={href}
      className={["folder-side-row", on && "on", over && "drop"].filter(Boolean).join(" ")}
      aria-current={on ? "page" : undefined}
      onDragOver={(e) => {
        if (!accepts(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={async (e) => {
        if (!accepts(e)) return;
        e.preventDefault();
        setOver(false);
        const ids = e.dataTransfer.getData(VIDEO_DRAG).split(",").filter(Boolean);
        for (const id of ids) {
          const res = await sendJson("PATCH", `/api/owner/videos/${id}`, { folder: target });
          if (!res.ok) return onError?.(res.message);
        }
        onMoved?.();
      }}
    >
      {icon}
      <span className="folder-side-label">{label}</span>
      <span className="num">{count}</span>
    </Link>
  );
}

function NameForm({
  value,
  onChange,
  busy,
  label,
  onSubmit,
  onCancel,
}: {
  value: string;
  onChange: (v: string) => void;
  busy: boolean;
  label: string;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  return (
    <form
      className="folder-side-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <input
        className="input"
        autoFocus
        maxLength={80}
        placeholder="Folder name"
        aria-label={label}
        value={value}
        disabled={busy}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
        }}
        onBlur={() => {
          if (!value.trim()) onCancel();
        }}
      />
    </form>
  );
}

/** A library row the owner can drag onto a folder. */
export function DraggableVideo({ id, children }: { id: string; children: ReactNode }) {
  const [dragging, setDragging] = useState(false);
  return (
    <li
      draggable
      className={dragging ? "dragging" : undefined}
      onDragStart={(e) => {
        e.dataTransfer.setData(VIDEO_DRAG, id);
        e.dataTransfer.effectAllowed = "move";
        setDragging(true);
      }}
      onDragEnd={() => setDragging(false)}
    >
      {children}
    </li>
  );
}
