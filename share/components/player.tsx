"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { DownloadIcon } from "@/components/icons";
import { sendJson } from "@/lib/client";
import { formatDuration, formatRelative } from "@/lib/format";

export interface PlayerComment {
  id: string;
  kind: "comment" | "reaction";
  name: string;
  body: string;
  atSec: number | null;
  createdAt: string;
}

interface Props {
  id: string;
  title: string;
  subtitle: string;
  durationSec: number;
  width: number;
  height: number;
  hasPoster: boolean;
  allowComments: boolean;
  canDownload: boolean;
  /** owner previews are never counted, so no events are sent */
  track: boolean;
  reactions: readonly string[];
  initialComments: PlayerComment[];
  /** server clock at render, so relative times match on both sides */
  now: number;
  /** a WebVTT track is served at /api/v/{id}/captions */
  hasCaptions: boolean;
  /** [atSec, title], sorted */
  chapters: [number, string][];
  cta: { label: string; url: string } | null;
  /** Embedded in another site: just the video, no title, toolbar or comments. */
  embed?: boolean;
}

type Range = [number, number];

const SPEEDS = [1, 1.25, 1.5, 2];
const NAME_KEY = "spool:name";

function newSessionId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function mergeRanges(ranges: Range[]): Range[] {
  const sorted = ranges.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out: Range[] = [];
  for (const [from, to] of sorted) {
    const last = out[out.length - 1];
    if (last && from <= last[1] + 0.05) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}

async function fetchSource(id: string): Promise<string | "reload" | null> {
  try {
    const res = await fetch(`/api/v/${id}/source`, {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (res.status === 401 || res.status === 404) return "reload";
    const data = (await res.json()) as { url?: string };
    return res.ok && data.url ? data.url : null;
  } catch {
    return null;
  }
}

/** Seconds from ?t= or #t= in the address, or 0. */
function startFromUrl(): number {
  if (typeof window === "undefined") return 0;
  const raw =
    new URLSearchParams(window.location.search).get("t") ??
    /(?:^#|&)t=(\d+(?:\.\d+)?)/.exec(window.location.hash)?.[1];
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function Player(props: Props) {
  const { id, durationSec, allowComments, track } = props;
  const videoRef = useRef<HTMLVideoElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const watch = useRef({
    ranges: [] as Range[],
    segStart: null as number | null,
    last: 0,
    started: false,
    sessionId: "",
  });
  const resume = useRef({ at: 0, lastReload: 0 });

  const [src, setSrc] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [rate, setRate] = useState(1);
  const [sec, setSec] = useState(0);
  const [comments, setComments] = useState(props.initialComments);
  const [pin, setPin] = useState(true);
  const [posting, setPosting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);

  const applySource = useCallback((result: string | "reload" | null) => {
    if (result === "reload") {
      // unlock cookie ran out, or the link was closed: the page itself now shows the right thing
      window.location.reload();
      return;
    }
    setLoadError(result === null);
    setSrc(result);
  }, []);

  const loadSource = useCallback(() => {
    void fetchSource(id).then(applySource);
  }, [id, applySource]);

  useEffect(() => {
    let live = true;
    void fetchSource(id).then((result) => {
      if (live) applySource(result);
    });
    return () => {
      live = false;
    };
  }, [id, applySource]);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(NAME_KEY);
      if (saved && nameRef.current && !nameRef.current.value)
        nameRef.current.value = saved;
    } catch {
      // storage can be blocked; the field just starts empty
    }
  }, []);

  /* ---------- watch tracking ---------- */

  const closeSegment = useCallback(() => {
    const w = watch.current;
    if (w.segStart !== null && w.last > w.segStart)
      w.ranges = mergeRanges([...w.ranges, [w.segStart, w.last]]);
    w.segStart = null;
  }, []);

  const send = useCallback(
    (type: "start" | "progress" | "end" | "cta", beacon = false) => {
      if (!track) return;
      const w = watch.current;
      if (!w.started) return;
      if (!w.sessionId) w.sessionId = newSessionId();
      const open: Range[] =
        w.segStart !== null && w.last > w.segStart
          ? [[w.segStart, w.last]]
          : [];
      const payload = JSON.stringify({
        sessionId: w.sessionId,
        type,
        positionSec: Math.max(0, w.last),
        watched: mergeRanges([...w.ranges, ...open]).map(([a, b]) => [
          Math.round(a * 100) / 100,
          Math.round(b * 100) / 100,
        ]),
        referrer: document.referrer || undefined,
      });
      const url = `/api/v/${id}/events`;
      if (beacon && navigator.sendBeacon?.(url, payload)) return;
      void fetch(url, {
        method: "POST",
        credentials: "same-origin",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: payload,
      }).catch(() => {});
    },
    [id, track],
  );

  useEffect(() => {
    if (!track) return;
    const timer = window.setInterval(() => {
      const v = videoRef.current;
      if (v && !v.paused && !v.ended) send("progress");
    }, 5000);
    const leave = () => send("progress", true);
    const hidden = () => {
      if (document.visibilityState === "hidden") leave();
    };
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [send, track]);

  function onPlay() {
    const v = videoRef.current;
    if (!v) return;
    setEnded(false);
    const w = watch.current;
    w.segStart = v.currentTime;
    w.last = v.currentTime;
    if (!w.started) {
      w.started = true;
      send("start");
    }
  }

  function onTimeUpdate() {
    const v = videoRef.current;
    if (!v) return;
    const t = v.currentTime;
    const w = watch.current;
    if (!v.paused && !v.seeking) {
      if (w.segStart === null) w.segStart = t;
      else if (t < w.last || t - w.last > 1.5 * Math.max(1, v.playbackRate)) {
        closeSegment();
        w.segStart = t;
      }
      w.last = t;
    }
    resume.current.at = t;
    const whole = Math.floor(t);
    setSec((prev) => (prev === whole ? prev : whole));
  }

  function onPause() {
    closeSegment();
    send("progress");
  }

  function onEnded() {
    const w = watch.current;
    w.last = Math.max(w.last, videoRef.current?.duration || durationSec);
    closeSegment();
    send("end");
    setEnded(true);
  }

  function pressCta() {
    // counted once per viewing session; the link itself opens in a new tab
    if (!watch.current.started) watch.current.started = true;
    send("cta", true);
  }

  function onVideoError() {
    // a presigned URL can run out mid-session; fetch a fresh one once, then give up
    const nowMs = Date.now();
    if (nowMs - resume.current.lastReload < 15_000) {
      setLoadError(true);
      return;
    }
    resume.current.lastReload = nowMs;
    setSrc(null);
    loadSource();
  }

  // Transcript timestamps on the page are #t= links: jump the player there.
  useEffect(() => {
    const onHash = () => {
      const t = startFromUrl();
      if (t > 0) seek(t);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seek reads refs only
  }, []);

  function onLoadedMetadata() {
    const v = videoRef.current;
    if (!v) return;
    v.playbackRate = rate;
    if (resume.current.at > 1 && v.currentTime < 1)
      v.currentTime = resume.current.at;
    else if (v.currentTime < 1) {
      // A start time in the address (?t=90 or #t=90), as used by transcript and chapter links.
      const start = startFromUrl();
      if (start > 0)
        v.currentTime = Math.min(
          start,
          Math.max(0, (v.duration || durationSec) - 0.1),
        );
    }
  }

  function seek(to: number) {
    const v = videoRef.current;
    if (!v) return;
    closeSegment();
    v.currentTime = Math.min(
      Math.max(0, to),
      Math.max(0, (v.duration || durationSec) - 0.1),
    );
    v.scrollIntoView({ block: "nearest", behavior: "smooth" });
    void v.play().catch(() => {});
  }

  function changeRate(next: number) {
    setRate(next);
    if (videoRef.current) videoRef.current.playbackRate = next;
  }

  /* ---------- comments and reactions ---------- */

  function currentName(): string {
    return nameRef.current?.value.trim().slice(0, 60) ?? "";
  }

  async function post(body: {
    name: string;
    body: string;
    atSec: number | null;
    kind: "comment" | "reaction";
  }) {
    const res = await sendJson<{ comment: PlayerComment }>(
      "POST",
      `/api/v/${id}/comments`,
      body,
    );
    if (res.ok) setComments((list) => [...list, res.data.comment]);
    return res;
  }

  async function submitComment(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const text = String(new FormData(form).get("body") ?? "").trim();
    const name = currentName();
    if (!name || !text) {
      setFormError("Add your name and a comment.");
      return;
    }
    setPosting(true);
    setFormError(null);
    try {
      window.localStorage.setItem(NAME_KEY, name);
    } catch {
      // not remembered, still posted
    }
    const res = await post({
      name,
      body: text,
      atSec: pin ? (videoRef.current?.currentTime ?? 0) : null,
      kind: "comment",
    });
    setPosting(false);
    if (res.ok) form.reset();
    else setFormError(res.message);
    if (res.ok && nameRef.current) nameRef.current.value = name;
  }

  async function react(emoji: string) {
    setFormError(null);
    const res = await post({
      name: currentName() || "Someone",
      body: emoji,
      atSec: videoRef.current?.currentTime ?? 0,
      kind: "reaction",
    });
    if (!res.ok) setFormError(res.message);
  }

  const textComments = comments.filter((c) => c.kind === "comment");
  const timed = comments.filter((c) => c.atSec !== null);
  const counts = new Map<string, number>();
  for (const c of comments)
    if (c.kind === "reaction")
      counts.set(c.body, (counts.get(c.body) ?? 0) + 1);

  const portrait = props.height > props.width;
  const chapters = props.chapters;
  const chapterAt = (t: number) => {
    let index = -1;
    chapters.forEach(([at], i) => {
      if (at <= t + 0.25) index = i;
    });
    return index;
  };
  const currentChapter = chapterAt(sec);
  const ctaLink = props.cta && (
    <a
      className="btn btn-primary cta"
      href={props.cta.url}
      target="_blank"
      rel="noopener noreferrer nofollow"
      onClick={pressCta}
    >
      {props.cta.label}
    </a>
  );

  return (
    <div className={props.embed ? "viewer-embed" : "viewer-grid"}>
      <div className="viewer-main">
        <div className="stage">
          <div
            className="stage-inner"
            style={{
              aspectRatio: `${props.width} / ${props.height}`,
              maxWidth: portrait
                ? `calc(78vh * ${props.width} / ${props.height})`
                : undefined,
            }}
          >
            {src && (
              <video
                ref={videoRef}
                src={src}
                poster={props.hasPoster ? `/api/v/${id}/poster` : undefined}
                controls
                playsInline
                preload="metadata"
                controlsList={props.canDownload ? undefined : "nodownload"}
                aria-label={props.title}
                onPlay={onPlay}
                onTimeUpdate={onTimeUpdate}
                onSeeking={closeSegment}
                onPause={onPause}
                onEnded={onEnded}
                onError={onVideoError}
                onLoadedMetadata={onLoadedMetadata}
              >
                {props.hasCaptions && (
                  <track
                    kind="captions"
                    src={`/api/v/${id}/captions`}
                    srcLang="en"
                    label="Captions"
                  />
                )}
              </video>
            )}
            {src && ended && props.cta && (
              <div
                className="endcard"
                role="dialog"
                aria-label="Video finished"
              >
                <p className="endcard-title">Thanks for watching</p>
                {ctaLink}
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setEnded(false);
                    seek(0);
                  }}
                >
                  Watch again
                </button>
              </div>
            )}
            {!src && (
              <div className="stage-msg" role="status">
                {loadError ? (
                  <>
                    <p>The video could not be loaded.</p>
                    <button type="button" className="btn" onClick={loadSource}>
                      Try again
                    </button>
                  </>
                ) : (
                  <p>Loading video</p>
                )}
              </div>
            )}
          </div>
        </div>

        {((allowComments && timed.length > 0) || chapters.length > 1) && (
          <div
            className="markers"
            role="group"
            aria-label="Chapters and comments on the timeline"
          >
            {chapters.length > 1 &&
              chapters.map(([at, title], i) => (
                <button
                  key={`ch-${i}`}
                  type="button"
                  className="marker marker-chapter"
                  style={{
                    left: `${Math.min(100, (at / durationSec) * 100)}%`,
                  }}
                  title={`${formatDuration(at)} ${title}`}
                  aria-label={`Chapter: ${title}, at ${formatDuration(at)}. Jump there.`}
                  onClick={() => seek(at)}
                />
              ))}
            {allowComments &&
              timed.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={
                    c.kind === "reaction" ? "marker marker-reaction" : "marker"
                  }
                  style={{
                    left: `${Math.min(100, ((c.atSec ?? 0) / durationSec) * 100)}%`,
                  }}
                  title={`${c.name} at ${formatDuration(c.atSec ?? 0)}${c.kind === "reaction" ? ` ${c.body}` : ""}`}
                  aria-label={`${c.kind === "reaction" ? "Reaction" : "Comment"} by ${c.name} at ${formatDuration(c.atSec ?? 0)}. Jump there.`}
                  onClick={() => seek(c.atSec ?? 0)}
                />
              ))}
          </div>
        )}

        {!props.embed && (
          <>
            <div className="viewer-title">
              <h1>{props.title}</h1>
              <p className="muted">{props.subtitle}</p>
              {ctaLink && <div className="cta-row">{ctaLink}</div>}
            </div>

            {chapters.length > 1 && (
              <nav className="chapters" aria-labelledby="chapters-h">
                <h2 id="chapters-h">Chapters</h2>
                <ol>
                  {chapters.map(([at, title], i) => (
                    <li key={i}>
                      <button
                        type="button"
                        aria-current={i === currentChapter ? "true" : undefined}
                        onClick={() => seek(at)}
                      >
                        <span className="num">{formatDuration(at)}</span>
                        <span>{title}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              </nav>
            )}

            <div className="toolbar">
              <div className="seg" role="group" aria-label="Playback speed">
                {SPEEDS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={rate === s}
                    onClick={() => changeRate(s)}
                  >
                    {s}×
                  </button>
                ))}
              </div>
              <div className="row">
                {allowComments && (
                  <div
                    className="reactions"
                    role="group"
                    aria-label={`React at ${formatDuration(sec)}`}
                  >
                    {props.reactions.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        className="reaction"
                        aria-label={`React ${emoji} at ${formatDuration(sec)}`}
                        onClick={() => void react(emoji)}
                      >
                        {emoji}
                        {counts.has(emoji) && <span>{counts.get(emoji)}</span>}
                      </button>
                    ))}
                  </div>
                )}
                {props.canDownload && (
                  <a className="btn" href={`/api/v/${id}/download`} download>
                    <DownloadIcon />
                    Download
                  </a>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {allowComments && !props.embed && (
        <aside className="panel panel-pad" aria-labelledby="comments-h">
          <h2 id="comments-h">Comments</h2>
          {textComments.length === 0 ? (
            <p className="muted small" style={{ marginTop: 8 }}>
              No comments yet.
            </p>
          ) : (
            <ul className="comments" style={{ marginTop: 8 }}>
              {textComments.map((c) => (
                <li key={c.id} className="comment">
                  <div className="comment-meta">
                    <strong>{c.name}</strong>
                    {c.atSec !== null && (
                      <button
                        type="button"
                        className="timelink"
                        onClick={() => seek(c.atSec ?? 0)}
                      >
                        at {formatDuration(c.atSec)}
                      </button>
                    )}
                    <span>
                      {formatRelative(
                        c.createdAt,
                        Math.max(props.now, new Date(c.createdAt).getTime()),
                      )}
                    </span>
                  </div>
                  <p className="comment-body">{c.body}</p>
                </li>
              ))}
            </ul>
          )}

          <form className="comment-form stack" onSubmit={submitComment}>
            <div className="field">
              <label htmlFor="c-name">Your name</label>
              <input
                ref={nameRef}
                id="c-name"
                name="name"
                className="input"
                maxLength={60}
                autoComplete="name"
                required
              />
            </div>
            <div className="field">
              <label htmlFor="c-body">Comment</label>
              <textarea
                id="c-body"
                name="body"
                className="textarea"
                rows={3}
                maxLength={2000}
                required
              />
            </div>
            <label className="check">
              <input
                type="checkbox"
                checked={pin}
                onChange={(e) => setPin(e.target.checked)}
              />
              <span>
                Pin to <span className="num">{formatDuration(sec)}</span>
              </span>
            </label>
            {formError && (
              <p className="alert" role="alert">
                {formError}
              </p>
            )}
            <button
              type="submit"
              className="btn btn-primary"
              disabled={posting}
            >
              {posting ? "Posting" : "Post comment"}
            </button>
          </form>
        </aside>
      )}
    </div>
  );
}
