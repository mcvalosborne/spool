"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { sendJson } from "@/lib/client";
import { formatDuration } from "@/lib/format";

export interface PreviewTag {
  id: string;
  name: string;
  color: string;
}

export interface PreviewSnippet {
  id: string;
  tagId: string;
  startSec: number;
  endSec: number;
  quote: string;
  note: string | null;
  status: "suggested" | "accepted";
  source: "human" | "ai";
}

interface Props {
  id: string;
  title: string;
  width: number;
  height: number;
  durationSec: number;
  hasPoster: boolean;
  /** [start, end, text] */
  captions: [number, number, string][];
  /** [at, title] */
  chapters: [number, string][];
  tags: PreviewTag[];
  snippets: PreviewSnippet[];
  /** An AI key is saved in Settings, so "Suggest with AI" can run. */
  aiReady: boolean;
  /** Name of the transcription service with a saved key, or null. */
  transcriber?: string | null;
  /** A transcript is being made on the server right now. */
  transcribing?: boolean;
  /** New themes the AI spotted in this video, waiting to become tags. */
  ideas?: Array<{ id: string; name: string; description: string }>;
}

/**
 * The video and its transcript on the viewing-data page, so the owner can see what a recording is
 * without opening the link, and tag moments in it. Never counted as a view.
 */
export function OwnerPreview({
  id,
  title,
  width,
  height,
  durationSec,
  hasPoster,
  captions,
  chapters,
  tags,
  snippets,
  aiReady,
  transcriber = null,
  transcribing = false,
  ideas = [],
}: Props) {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(-1);
  // Transcript lines picked for tagging: the range from the first to the last.
  const [pick, setPick] = useState<[number, number] | null>(null);
  const [tagId, setTagId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiMsg, setAiMsg] = useState<{ ok: boolean; text: string } | null>(
    null,
  );

  const [ideaBusy, setIdeaBusy] = useState<string | null>(null);
  const [ideaMsg, setIdeaMsg] = useState<string | null>(null);

  async function idea(pid: string, action: "add" | "dismiss", name: string) {
    setIdeaBusy(pid);
    setIdeaMsg(null);
    const res = await sendJson<{ tagging?: boolean }>("POST", `/api/owner/proposals/${pid}`, { action });
    setIdeaBusy(null);
    if (!res.ok) return setIdeaMsg(res.message);
    if (action === "add") {
      setIdeaMsg(
        res.data.tagging
          ? `Added "${name}" to your tags. Finding its moments in this video now; they show up here in under a minute.`
          : `Added "${name}" to your tags.`,
      );
      if (res.data.tagging) {
        // Tagging starts 15 seconds after the last add, then takes a little while.
        [30_000, 60_000, 90_000].forEach((ms) => window.setTimeout(() => router.refresh(), ms));
      }
    }
    router.refresh();
  }

  const [making, setMaking] = useState(transcribing);
  const [makeMsg, setMakeMsg] = useState<{ ok: boolean; text: string } | null>(
    transcribing ? { ok: true, text: "Making the transcript. This page updates when it's ready." } : null,
  );

  async function makeTranscript() {
    setMaking(true);
    setMakeMsg({ ok: true, text: `Sending the audio to ${transcriber}. This can take a minute or two.` });
    const res = await sendJson<{ status: string }>("POST", `/api/owner/videos/${id}/transcribe`, {});
    if (!res.ok) {
      setMaking(false);
      return setMakeMsg({ ok: false, text: res.message });
    }
    if (res.data.status === "done") {
      setMaking(false);
      setMakeMsg({ ok: true, text: "Done. The transcript is in." });
      router.refresh();
    } else {
      setMakeMsg({ ok: true, text: "Making the transcript. This page updates when it's ready." });
    }
  }

  // While a transcript is being made, check every few seconds and show it when it lands.
  useEffect(() => {
    if (!making || captions.length > 0) return;
    let live = true;
    const timer = window.setInterval(async () => {
      const res = await sendJson<{ status: string }>("GET", `/api/owner/videos/${id}/transcribe`);
      if (!live) return;
      if (!res.ok) {
        window.clearInterval(timer);
        setMaking(false);
        setMakeMsg({ ok: false, text: res.message });
      } else if (res.data.status === "done" || res.data.status === "none") {
        window.clearInterval(timer);
        setMaking(false);
        setMakeMsg(res.data.status === "done" ? { ok: true, text: "Done. The transcript is in." } : null);
        router.refresh();
      }
    }, 5000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [making, captions.length, id, router]);

  async function suggest() {
    setAiBusy(true);
    setAiMsg({
      ok: true,
      text: "Reading the transcript. This can take a minute.",
    });
    const res = await sendJson<{ added: number; proposed?: number }>(
      "POST",
      `/api/owner/videos/${id}/ai-tag`,
      {},
    );
    setAiBusy(false);
    if (!res.ok) return setAiMsg({ ok: false, text: res.message });
    const { added, proposed = 0 } = res.data;
    const parts = [
      added ? `${added} suggested ${added === 1 ? "moment" : "moments"} to review below` : "",
      proposed ? `${proposed} new ${proposed === 1 ? "theme" : "themes"} spotted, shown under Tagged moments` : "",
    ].filter(Boolean);
    setAiMsg({
      ok: true,
      text: parts.length
        ? `Done: ${parts.join(", ")}.`
        : ideas.length
          ? `Done. No new moments for your tags. ${ideas.length} new ${ideas.length === 1 ? "theme" : "themes"} spotted in this video ${ideas.length === 1 ? "is" : "are"} waiting under Tagged moments.`
          : "Done. Nothing new matched your tags.",
    });
    router.refresh();
  }

  useEffect(() => {
    let live = true;
    fetch(`/api/v/${id}/source`, {
      credentials: "same-origin",
      cache: "no-store",
    })
      .then(async (res) => {
        const data = (await res.json()) as { url?: string };
        if (!live) return;
        if (res.ok && data.url) setSrc(data.url);
        else setFailed(true);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [id]);

  function onTime() {
    const t = videoRef.current?.currentTime ?? 0;
    let index = -1;
    for (let i = 0; i < captions.length; i++) {
      if (captions[i]![0] <= t + 0.05) index = i;
      else break;
    }
    setActive((prev) => (prev === index ? prev : index));
  }

  useEffect(() => {
    // keep the spoken line in view without moving the page itself
    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>('[aria-current="true"]');
    if (list && row)
      list.scrollTo({
        top: row.offsetTop - list.clientHeight / 2 + row.clientHeight / 2,
        behavior: "smooth",
      });
  }, [active]);

  function seek(to: number) {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = to;
    void v.play().catch(() => {});
  }

  const tagById = new Map(tags.map((t) => [t.id, t]));
  const duration = Math.max(durationSec, 0.1);
  const accepted = snippets.filter((s) => s.status === "accepted");

  /** Colour of the first accepted tag covering a caption line, for the transcript tint. */
  function lineTag(start: number, end: number): PreviewTag | undefined {
    const s = accepted.find(
      (x) => x.startSec < end - 0.05 && x.endSec > start + 0.05,
    );
    return s ? tagById.get(s.tagId) : undefined;
  }

  function togglePick(i: number, extend: boolean) {
    setError(null);
    setPick((cur) => {
      if (!cur) return [i, i];
      if (extend || i === cur[1] + 1 || i === cur[0] - 1)
        return [Math.min(cur[0], i), Math.max(cur[1], i)];
      if (cur[0] === i && cur[1] === i) return null;
      return [i, i];
    });
  }

  async function act(
    method: "POST" | "PATCH" | "DELETE",
    url: string,
    body?: unknown,
  ) {
    setBusy(true);
    setError(null);
    const res = await sendJson(method, url, body);
    setBusy(false);
    if (!res.ok) {
      setError(res.message);
      return false;
    }
    router.refresh();
    return true;
  }

  async function tagPicked() {
    if (!pick || !tagId) return;
    const startSec = captions[pick[0]]![0];
    const endSec = captions[pick[1]]![1];
    const ok = await act("POST", `/api/owner/videos/${id}/snippets`, {
      snippets: [{ tagId, startSec, endSec }],
    });
    if (ok) setPick(null);
  }

  const portrait = height > width;
  const sorted = [...snippets].sort((a, b) => a.startSec - b.startSec);
  // Themes in the order they first come up in the video.
  const themeOrder = [...new Set(sorted.map((x) => x.tagId))];

  const toReview = snippets.filter((s) => s.status === "suggested").length;

  return (
    <>
      <div className="preview preview-split">
        <div className="preview-video panel">
          <div
            className="stage-inner"
            style={{
              aspectRatio: `${width} / ${height}`,
              maxWidth: portrait
                ? `calc(60vh * ${width} / ${height})`
                : undefined,
            }}
          >
            {src ? (
              <video
                ref={videoRef}
                src={src}
                poster={hasPoster ? `/api/v/${id}/poster` : undefined}
                controls
                playsInline
                preload="metadata"
                aria-label={title}
                onTimeUpdate={onTime}
              />
            ) : (
              <div className="stage-msg" role="status">
                <p>
                  {failed ? "The video could not be loaded." : "Loading video"}
                </p>
              </div>
            )}
          </div>
          {snippets.length > 0 && (
            <div
              className="tag-strip"
              role="group"
              aria-label="Tagged moments on the timeline"
            >
              {sorted.map((s) => {
                const t = tagById.get(s.tagId);
                return (
                  <button
                    key={s.id}
                    type="button"
                    className={
                      s.status === "suggested" ? "seg seg-suggested" : "seg"
                    }
                    style={{
                      left: `${(s.startSec / duration) * 100}%`,
                      width: `${Math.max(0.8, ((s.endSec - s.startSec) / duration) * 100)}%`,
                      ["--tag" as string]: t?.color ?? "#8b8f98",
                    }}
                    title={`${t?.name ?? "Tag"} · ${formatDuration(s.startSec)}${s.quote ? ` · ${s.quote.slice(0, 80)}` : ""}`}
                    aria-label={`${t?.name ?? "Tag"} at ${formatDuration(s.startSec)}`}
                    onClick={() => seek(s.startSec)}
                  />
                );
              })}
            </div>
          )}
          {snippets.length > 0 && (
            <ul className="tag-strip-key" aria-label="Tags in this video">
              {[...new Set(sorted.map((s) => s.tagId))].map((tid) => {
                const t = tagById.get(tid);
                if (!t) return null;
                const n = sorted.filter((s) => s.tagId === tid).length;
                return (
                  <li key={tid} style={{ ["--tag" as string]: t.color }}>
                    {t.name} <span className="num muted">{n}</span>
                  </li>
                );
              })}
            </ul>
          )}
          {chapters.length > 1 && (
            <div
              className="preview-chapters"
              role="group"
              aria-label="Chapters"
            >
              {chapters.map(([at, name], i) => (
                <button
                  key={i}
                  type="button"
                  className="btn btn-sm"
                  onClick={() => seek(at)}
                >
                  <span className="num muted">{formatDuration(at)}</span> {name}
                </button>
              ))}
            </div>
          )}
        </div>
        {
          <div className="panel preview-transcript">
            <div className="transcript-head">
              <h3>Transcript</h3>
              {tags.length > 0 &&
                captions.length > 0 &&
                (aiReady ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={aiBusy}
                    onClick={() => void suggest()}
                  >
                    {aiBusy ? "Tagging…" : "Suggest with AI"}
                  </button>
                ) : (
                  <Link href="/dashboard/settings#ai" className="small muted">
                    Tag with AI
                  </Link>
                ))}
            </div>
            {aiMsg && (
              <p
                className={
                  aiMsg.ok ? "small muted ai-status" : "alert small ai-status"
                }
                role="status"
              >
                {aiMsg.text}
              </p>
            )}
            {captions.length === 0 ? (
              <div className="transcript-empty">
                <p>No transcript yet.</p>
                {transcriber && (
                  <div className="row transcript-make">
                    <button type="button" className="btn btn-sm btn-primary" disabled={making} onClick={() => void makeTranscript()}>
                      {making ? "Making the transcript…" : `Make a transcript with ${transcriber}`}
                    </button>
                  </div>
                )}
                {makeMsg && (
                  <p className={makeMsg.ok ? "small muted" : "alert small"} role="status">
                    {makeMsg.text}
                  </p>
                )}
                <p className="small muted">
                  {transcriber ? "Recorded on your Mac? " : ""}Open this recording in Spool for Mac. It makes the transcript
                  on your Mac and sends it here by itself, without uploading the
                  video again. On an older version, press{" "}
                  <b>Update the shared link</b> on the editor&apos;s Share page
                  tab. A transcript adds search, tags and topics to this page.
                  {!transcriber && (
                    <>
                      {" "}
                      Browser recording? Add an AssemblyAI or OpenAI key in{" "}
                      <Link href="/dashboard/settings#transcripts">Settings → Transcripts</Link>.
                    </>
                  )}
                </p>
              </div>
            ) : (
              <ol ref={listRef}>
                {captions.map(([start, end, text], i) => {
                  const t = lineTag(start, end);
                  const picked = !!pick && i >= pick[0] && i <= pick[1];
                  return (
                    <li
                      key={i}
                      className={picked ? "picked" : undefined}
                      style={
                        t
                          ? {
                              ["--tag" as string]: t.color,
                              boxShadow: `inset 3px 0 0 ${t.color}`,
                            }
                          : undefined
                      }
                    >
                      <button
                        type="button"
                        aria-current={i === active ? "true" : undefined}
                        onClick={() => seek(start)}
                      >
                        <span className="num">{formatDuration(start)}</span>
                        <span>{text}</span>
                      </button>
                      {tags.length > 0 && (
                        <button
                          type="button"
                          className="line-pick"
                          aria-pressed={picked}
                          aria-label={
                            picked ? "Unselect line" : "Select line to tag"
                          }
                          title="Select to tag (shift-click to select a range)"
                          onClick={(e) => togglePick(i, e.shiftKey)}
                        >
                          {picked ? "✓" : "+"}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
            {pick && (
              <div className="pick-bar">
                <span className="small num">
                  {pick[1] - pick[0] + 1}{" "}
                  {pick[1] === pick[0] ? "line" : "lines"} ·{" "}
                  {formatDuration(captions[pick[0]]![0])}
                </span>
                <select
                  className="input"
                  value={tagId}
                  onChange={(e) => setTagId(e.target.value)}
                  aria-label="Tag"
                >
                  <option value="">Choose a tag</option>
                  {tags.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={!tagId || busy}
                  onClick={() => void tagPicked()}
                >
                  Tag
                </button>
                <button
                  type="button"
                  className="link-btn small"
                  onClick={() => setPick(null)}
                >
                  Clear
                </button>
              </div>
            )}
            {tags.length === 0 && (
              <p className="small muted transcript-hint">
                <Link href="/dashboard/tags">Add tags</Link> to mark moments in
                this transcript.
              </p>
            )}
          </div>
        }
      </div>

      {(snippets.length > 0 || error || ideas.length > 0) && (
        <section className="section" id="tags" aria-labelledby="tags-h">
          <div className="section-head">
            <h2 id="tags-h">Tagged moments</h2>
            {toReview > 0 && (
              <div className="row">
                <span className="badge badge-suggested">
                  {toReview} to review
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() =>
                    void act(
                      "POST",
                      `/api/owner/videos/${id}/snippets/accept`,
                      {},
                    )
                  }
                >
                  Accept all
                </button>
              </div>
            )}
          </div>
          {ideas.length > 0 && (
            <div className="panel theme-ideas">
              <p className="theme-ideas-head">
                <b>New themes spotted in this video.</b>{" "}
                <span className="muted">Add one to your tags and Spool marks where it comes up here and in other videos.</span>
              </p>
              <ul>
                {ideas.map((p) => (
                  <li key={p.id}>
                    <div>
                      <b>{p.name}</b>
                      {p.description && <span className="muted"> · {p.description}</span>}
                    </div>
                    <div className="row">
                      <button type="button" className="btn btn-sm" disabled={ideaBusy !== null} onClick={() => void idea(p.id, "add", p.name)}>
                        Add tag
                      </button>
                      <button type="button" className="link-btn small" disabled={ideaBusy !== null} onClick={() => void idea(p.id, "dismiss", p.name)}>
                        Dismiss
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              {ideaMsg && (
                <p className="small muted" role="status">
                  {ideaMsg}
                </p>
              )}
            </div>
          )}
          {ideas.length === 0 && ideaMsg && (
            <p className="small muted" role="status">
              {ideaMsg}
            </p>
          )}
          <div className="topic-summary" aria-label="Topics in this video">
            {[...new Set(sorted.map((x) => x.tagId))].map((tid) => {
              const t = tagById.get(tid);
              const mine = sorted.filter((x) => x.tagId === tid);
              const ok = mine.filter((x) => x.status === "accepted");
              return (
                <button
                  key={tid}
                  type="button"
                  className="topic-chip"
                  style={{ ["--tag" as string]: t?.color ?? "#8b8f98" }}
                  onClick={() => seek((ok[0] ?? mine[0])!.startSec)}
                  title={`Jump to the first ${t?.name ?? "tag"} moment`}
                >
                  {t?.name ?? "Tag"}
                  <span className="num">{ok.length}</span>
                  {mine.length > ok.length && (
                    <span className="topic-pending">
                      +{mine.length - ok.length}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {error && (
            <p className="alert small" role="alert">
              {error}
            </p>
          )}
          <div className="theme-groups">
            {themeOrder.map((tid) => {
              const t = tagById.get(tid);
              const mine = sorted.filter((x) => x.tagId === tid);
              const pending = mine.filter((x) => x.status === "suggested").length;
              return (
                <section
                  key={tid}
                  className="panel theme-group"
                  style={{ ["--tag" as string]: t?.color ?? "#8b8f98" }}
                  aria-label={t?.name ?? "Tag"}
                >
                  <div className="theme-head">
                    <h3>
                      <span className="theme-dot" aria-hidden="true" />
                      {t?.name ?? "Tag"}
                    </h3>
                    <span className="small muted num">
                      {mine.length} {mine.length === 1 ? "moment" : "moments"}
                      {pending > 0 && <span className="topic-pending"> · {pending} to review</span>}
                    </span>
                    {pending > 1 && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={busy}
                        onClick={() => void act("POST", `/api/owner/videos/${id}/snippets/accept`, { tagId: tid })}
                      >
                        Accept {pending}
                      </button>
                    )}
                  </div>
                  <ul className="moment-list">
                    {mine.map((s) => (
                      <li key={s.id} className={s.status === "suggested" ? "is-suggested" : undefined}>
                        <button type="button" className="num moment-time link-btn" onClick={() => seek(s.startSec)}>
                          {formatDuration(s.startSec)}
                        </button>
                        <div>
                          <p className="moment-quote">&ldquo;{s.quote || "…"}&rdquo;</p>
                          {(s.note || s.source === "ai") && (
                            <p className="small muted">
                              {s.source === "ai" && (s.status === "suggested" ? "Suggested by AI" : "Tagged by AI")}
                              {s.note && `${s.source === "ai" ? " · " : ""}${s.note}`}
                            </p>
                          )}
                        </div>
                        <div className="row moment-actions">
                          {s.status === "suggested" && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={busy}
                              onClick={() => void act("PATCH", `/api/owner/snippets/${s.id}`, { status: "accepted" })}
                            >
                              Accept
                            </button>
                          )}
                          {tags.length > 1 && (
                            <select
                              className="input moment-move"
                              aria-label="Move to another tag"
                              value=""
                              disabled={busy}
                              onChange={(e) =>
                                e.target.value &&
                                void act("PATCH", `/api/owner/snippets/${s.id}`, { tagId: e.target.value, status: "accepted" })
                              }
                            >
                              <option value="">Move to…</option>
                              {tags
                                .filter((x) => x.id !== s.tagId)
                                .map((x) => (
                                  <option key={x.id} value={x.id}>
                                    {x.name}
                                  </option>
                                ))}
                            </select>
                          )}
                          <button
                            type="button"
                            className="link-btn small"
                            disabled={busy}
                            onClick={() => void act("DELETE", `/api/owner/snippets/${s.id}`)}
                          >
                            {s.status === "suggested" ? "Reject" : "Remove"}
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        </section>
      )}
    </>
  );
}
