"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CheckIcon, CopyIcon, DownloadIcon, RecordIcon } from "@/components/icons";
import { canAddCamera, composeCamera } from "@/lib/camera-compose";
import { sendJson } from "@/lib/client";

type Phase = "setup" | "recording" | "review" | "uploading" | "done";

interface Take {
  blob: Blob;
  url: string;
  contentType: "video/mp4" | "video/webm";
  durationSec: number;
  width: number;
  height: number;
}

interface Target {
  url: string;
  method: string;
  headers: Record<string, string>;
}

/** MP4 first: it plays and seeks everywhere. Chrome's WebM has no duration in the file. */
const TYPES = [
  "video/mp4;codecs=avc1,mp4a.40.2",
  "video/mp4;codecs=avc1,opus",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

function pickType(): string | undefined {
  return TYPES.find((t) => MediaRecorder.isTypeSupported(t));
}

const noSubscribe = () => () => {};
/** iPads also say "Macintosh" but can't share their screen, so they fail the `supported` check first. */
const onMac = () => /Macintosh|Mac OS X/.test(navigator.userAgent);

const defaultTitle = () =>
  `Recording, ${new Date().toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`;

const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

/** PUT a file with upload progress (fetch has none). */
function put(target: Target, body: Blob, onProgress?: (fraction: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(target.method, target.url);
    for (const [k, v] of Object.entries(target.headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(e.loaded / e.total);
    };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload failed (${xhr.status}).`)));
    xhr.onerror = () => reject(new Error("The upload was blocked or the connection dropped."));
    xhr.send(body);
  });
}

/** A JPEG of an early frame, for the library thumbnail. Null when the browser can't draw it. */
async function posterFrom(video: HTMLVideoElement): Promise<Blob | null> {
  try {
    if (Number.isFinite(video.duration) && video.duration > 1) {
      await new Promise<void>((resolve) => {
        video.addEventListener("seeked", () => resolve(), { once: true });
        video.currentTime = Math.min(1, video.duration / 2);
      });
    }
    const scale = Math.min(1, 1280 / (video.videoWidth || 1280));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round((video.videoWidth || 1280) * scale);
    canvas.height = Math.round((video.videoHeight || 720) * scale);
    canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    video.currentTime = 0;
    return blob;
  } catch {
    return null;
  }
}

/** Screen recording with the browser's own picker, uploaded straight into the library. */
export function BrowserRecorder({ folders, folder: startFolder, maxBytes }: { folders: string[]; folder: string; maxBytes: number }) {
  // null while rendering on the server, then whether this browser can record the screen.
  const supported = useSyncExternalStore(
    noSubscribe,
    () => typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia,
    () => null,
  );
  const [phase, setPhase] = useState<Phase>("setup");
  const [title, setTitle] = useState("");
  const [folder, setFolder] = useState(startFolder);
  const [useMic, setUseMic] = useState(true);
  const [useCamera, setUseCamera] = useState(true);
  const cameraOk = useSyncExternalStore(noSubscribe, canAddCamera, () => false);
  const live = useRef<HTMLVideoElement | null>(null);
  const [liveStream, setLiveStream] = useState<MediaStream | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [take, setTake] = useState<Take | null>(null);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<{ id: string; shareUrl: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const isMac = useSyncExternalStore(noSubscribe, onMac, () => false);
  const [macAnyway, setMacAnyway] = useState(false);
  // The uploaded file, kept so it can be downloaded and opened in the Mac app.
  const [uploaded, setUploaded] = useState<{ url: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const recorder = useRef<MediaRecorder | null>(null);
  const cleanup = useRef<() => void>(() => {});
  const preview = useRef<HTMLVideoElement | null>(null);

  useEffect(() => () => cleanup.current(), []);

  useEffect(() => {
    if (live.current) live.current.srcObject = liveStream;
  }, [liveStream]);

  // Warn before leaving mid-recording or mid-upload.
  useEffect(() => {
    if (phase !== "recording" && phase !== "uploading" && phase !== "review") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [phase]);

  async function start() {
    setError(null);
    setNotice(null);
    let display: MediaStream;
    try {
      display = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: true });
    } catch {
      return setError("Recording didn't start. Pick a screen, window or tab, then press Share.");
    }

    let mic: MediaStream | null = null;
    if (useMic) {
      try {
        mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      } catch {
        setNotice("The browser blocked the microphone, so this recording has no voice.");
      }
    }

    let cam: MediaStream | null = null;
    if (useCamera && cameraOk) {
      try {
        cam = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
        });
      } catch {
        setNotice("The browser blocked the camera, so this recording has no camera bubble.");
      }
    }

    const screenTrack = display.getVideoTracks()[0]!;
    let composed: ReturnType<typeof composeCamera> | null = null;
    if (cam) {
      try {
        composed = composeCamera(screenTrack, cam.getVideoTracks()[0]!);
      } catch {
        cam.getTracks().forEach((t) => t.stop());
        cam = null;
        setNotice("This browser couldn't add the camera, so this recording is the screen only.");
      }
    }
    const video = composed?.track ?? screenTrack;
    const audio = [...display.getAudioTracks(), ...(mic?.getAudioTracks() ?? [])];
    let context: AudioContext | null = null;
    const tracks: MediaStreamTrack[] = [video];
    if (audio.length > 1) {
      // MediaRecorder keeps only one audio track, so mix shared sound and the mic into one.
      context = new AudioContext();
      const mix = context.createMediaStreamDestination();
      for (const t of audio) context.createMediaStreamSource(new MediaStream([t])).connect(mix);
      tracks.push(...mix.stream.getAudioTracks());
    } else {
      tracks.push(...audio);
    }

    const type = pickType();
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(new MediaStream(tracks), { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: 6_000_000 });
    } catch {
      display.getTracks().forEach((t) => t.stop());
      mic?.getTracks().forEach((t) => t.stop());
      cam?.getTracks().forEach((t) => t.stop());
      composed?.stop();
      return setError("This browser can't record video. Try Chrome, Edge or Safari.");
    }

    const { width = 1920, height = 1080 } = composed ? { width: composed.width, height: composed.height } : screenTrack.getSettings();
    const chunks: Blob[] = [];
    const started = performance.now();
    const timer = window.setInterval(() => setElapsed((performance.now() - started) / 1000), 250);

    cleanup.current = () => {
      window.clearInterval(timer);
      display.getTracks().forEach((t) => t.stop());
      mic?.getTracks().forEach((t) => t.stop());
      cam?.getTracks().forEach((t) => t.stop());
      composed?.stop();
      setLiveStream(null);
      void context?.close();
    };

    rec.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    rec.onstop = () => {
      const durationSec = (performance.now() - started) / 1000;
      cleanup.current();
      cleanup.current = () => {};
      const contentType = rec.mimeType.startsWith("video/mp4") ? "video/mp4" : "video/webm";
      const blob = new Blob(chunks, { type: contentType });
      if (blob.size === 0) {
        setPhase("setup");
        return setError("Nothing was recorded. Try again.");
      }
      setTake({ blob, url: URL.createObjectURL(blob), contentType, durationSec, width, height });
      setPhase("review");
    };
    // The browser's own "Stop sharing" bar ends the recording too.
    screenTrack.addEventListener("ended", () => {
      if (rec.state !== "inactive") rec.stop();
    });

    recorder.current = rec;
    if (composed) setLiveStream(new MediaStream([composed.track]));
    setElapsed(0);
    rec.start(1000);
    setPhase("recording");
  }

  function stop() {
    if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop();
  }

  function discard() {
    if (take) URL.revokeObjectURL(take.url);
    setTake(null);
    setError(null);
    setPhase("setup");
  }

  async function upload() {
    if (!take) return;
    if (take.blob.size > maxBytes) {
      return setError(`This recording is ${Math.round(take.blob.size / 1e6)} MB, over your site's ${Math.round(maxBytes / 1e6)} MB limit. Download it instead.`);
    }
    setError(null);
    setPhase("uploading");
    setProgress(0);

    const poster = preview.current ? await posterFrom(preview.current) : null;
    const created = await sendJson<{ id: string; shareUrl: string; upload: Target; posterUpload: Target | null }>(
      "POST",
      "/api/owner/videos",
      {
        title: title.trim() || defaultTitle(),
        durationSec: Math.max(0.1, Math.round(take.durationSec * 10) / 10),
        width: take.width,
        height: take.height,
        sizeBytes: take.blob.size,
        contentType: take.contentType,
        hasPoster: !!poster,
        ...(folder ? { folder } : {}),
      },
    );
    if (!created.ok) {
      setPhase("review");
      return setError(created.message);
    }

    try {
      await put(created.data.upload, take.blob, setProgress);
      if (poster && created.data.posterUpload) await put(created.data.posterUpload, poster).catch(() => {});
    } catch (e) {
      setPhase("review");
      return setError(e instanceof Error ? e.message : "The upload failed.");
    }

    const done = await sendJson<{ id: string; shareUrl: string }>("POST", `/api/owner/videos/${created.data.id}/complete`);
    if (!done.ok) {
      setPhase("review");
      return setError(done.message);
    }
    setUploaded(take.contentType === "video/mp4" ? { url: take.url, name: `${title.trim() || "recording"}.mp4` } : null);
    if (take.contentType !== "video/mp4") URL.revokeObjectURL(take.url);
    setTake(null);
    setResult(done.data);
    setPhase("done");
  }

  if (supported === false) {
    return (
      <div className="panel panel-pad">
        <p>This browser can&apos;t record the screen.</p>
        <p className="small muted">Use Chrome, Edge, Firefox or Safari on a computer. Phones and tablets can&apos;t share their screen with a web page.</p>
      </div>
    );
  }

  if (phase === "done" && result) {
    return (
      <div className="panel panel-pad stack rec-done">
        <p className="rec-done-head">
          <CheckIcon size={18} /> Uploaded. The link is ready.
        </p>
        <div className="row">
          <input className="input" readOnly value={result.shareUrl} aria-label="Share link" onFocus={(e) => e.currentTarget.select()} />
          <button
            type="button"
            className="btn"
            onClick={() => {
              void navigator.clipboard.writeText(result.shareUrl).then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1500);
              });
            }}
          >
            {copied ? <CheckIcon size={15} /> : <CopyIcon size={15} />}
            {copied ? "Copied" : "Copy link"}
          </button>
        </div>
        <div className="row">
          <Link href={`/dashboard/${result.id}`} className="btn btn-primary">
            Link settings and stats
          </Link>
          <button
            type="button"
            className="btn btn-quiet"
            onClick={() => {
              if (uploaded) URL.revokeObjectURL(uploaded.url);
              setUploaded(null);
              setResult(null);
              setPhase("setup");
            }}
          >
            Record another
          </button>
        </div>
        <div className="rec-nudge">
          <p>
            <b>Want it to look edited?</b>{" "}
            {uploaded
              ? "Download the file and open it in Spool for Mac with Import video. Add a background, captions and cuts by deleting words."
              : "Spool for Mac adds backgrounds, captions and cuts by deleting words. It opens MP4 files, which Chrome, Edge and Safari record."}
          </p>
          <div className="row">
            {uploaded && (
              <a className="btn btn-sm" href={uploaded.url} download={uploaded.name}>
                <DownloadIcon size={14} />
                Download MP4
              </a>
            )}
            <a className="btn btn-sm btn-quiet" href="/download">
              Get Spool for Mac
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="stack">
      {(phase === "setup" || phase === "review" || phase === "uploading") && (
        <div className="panel panel-pad stack">
          <div className="field">
            <label htmlFor="rec-title">Title</label>
            <input
              id="rec-title"
              className="input"
              maxLength={200}
              placeholder="Untitled recording (dated when you upload)"
              value={title}
              disabled={phase === "uploading"}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="rec-folder">Folder</label>
            <select id="rec-folder" className="input" value={folder} disabled={phase === "uploading"} onChange={(e) => setFolder(e.target.value)}>
              <option value="">No folder</option>
              {folders.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </div>
          {phase === "setup" && (
            <>
              <label className="row small">
                <input type="checkbox" checked={useMic} onChange={(e) => setUseMic(e.target.checked)} />
                Record my microphone
              </label>
              {cameraOk ? (
                <label className="row small">
                  <input type="checkbox" checked={useCamera} onChange={(e) => setUseCamera(e.target.checked)} />
                  Show my camera in a bubble (bottom left)
                </label>
              ) : (
                <p className="small muted">The camera bubble works in Chrome and Edge.</p>
              )}
            </>
          )}
        </div>
      )}

      {phase === "setup" && isMac && !macAnyway && (
        <div className="panel panel-pad rec-mac">
          <p>
            <b>You&apos;re on a Mac.</b> Spool for Mac records with zooms that follow your clicks, a camera bubble and
            editing. Recordings share to this site the same way.
          </p>
          <div className="row">
            <a className="btn btn-primary" href="/download">
              <DownloadIcon size={15} />
              Download for Mac
            </a>
            <button type="button" className="btn btn-quiet" onClick={() => setMacAnyway(true)}>
              Record in the browser anyway
            </button>
          </div>
        </div>
      )}

      {phase === "setup" && (!isMac || macAnyway) && (
        <div className="stack">
          <div>
            <button type="button" className="btn btn-primary" disabled={supported === null} onClick={() => void start()}>
              <RecordIcon size={16} />
              Start recording
            </button>
          </div>
          <p className="small muted">
            Your browser asks what to share. To include sound from a tab, pick the tab and turn on &ldquo;Share tab audio&rdquo;.
          </p>
        </div>
      )}

      {phase === "recording" && (
        <div className="panel panel-pad rec-live">
          <span className="rec-dot" aria-hidden="true" />
          <span className="num rec-clock" aria-live="off">
            {clock(elapsed)}
          </span>
          {liveStream && <video ref={live} className="rec-live-preview" autoPlay muted playsInline aria-label="What's being recorded" />}
          <span className="muted small">Recording. Switch to what you want to show.</span>
          <button type="button" className="btn btn-primary" onClick={stop}>
            Stop
          </button>
        </div>
      )}

      {(phase === "review" || phase === "uploading") && take && (
        <div className="stack">
          <video ref={preview} className="rec-preview" src={take.url} controls playsInline preload="auto" />
          {phase === "uploading" ? (
            <div className="stack">
              <progress className="rec-progress" value={progress} max={1} aria-label="Upload progress" />
              <p className="small muted num">Uploading {Math.round(progress * 100)}%. Keep this tab open.</p>
            </div>
          ) : (
            <div className="row">
              <button type="button" className="btn btn-primary" onClick={() => void upload()}>
                Upload to library
              </button>
              <a className="btn" href={take.url} download={`${title.trim() || "recording"}.${take.contentType === "video/mp4" ? "mp4" : "webm"}`}>
                Download
              </a>
              <button type="button" className="btn btn-quiet" onClick={discard}>
                Discard
              </button>
              <span className="small muted num">
                {clock(take.durationSec)} · {Math.max(1, Math.round(take.blob.size / 1e6))} MB
              </span>
            </div>
          )}
        </div>
      )}

      {notice && <p className="small muted">{notice}</p>}
      {error && (
        <p className="alert small" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
