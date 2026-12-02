/**
 * Browser-side: draws the camera as a round bubble over the screen recording.
 *
 * Uses the browser's frame-by-frame track API (Chrome and Edge), driven by camera frames, so it
 * keeps running while the Spool tab is in the background and the bubble keeps moving even when the
 * screen is still. Browsers without that API record the screen only.
 */

interface FrameReader {
  read(): Promise<{ done: boolean; value?: VideoFrame }>;
  cancel(): Promise<void>;
}
interface FrameWriter {
  write(frame: VideoFrame): Promise<void>;
  close(): Promise<void>;
}
type ProcessorCtor = new (init: { track: MediaStreamTrack }) => { readable: { getReader(): FrameReader } };
type GeneratorCtor = new (init: { kind: "video" }) => MediaStreamTrack & { writable: { getWriter(): FrameWriter } };

const api = () => {
  const w = globalThis as unknown as { MediaStreamTrackProcessor?: ProcessorCtor; MediaStreamTrackGenerator?: GeneratorCtor };
  return w.MediaStreamTrackProcessor && w.MediaStreamTrackGenerator && typeof VideoFrame !== "undefined" && typeof OffscreenCanvas !== "undefined"
    ? { Processor: w.MediaStreamTrackProcessor, Generator: w.MediaStreamTrackGenerator }
    : null;
};

export const canAddCamera = () => api() !== null;

export interface Composed {
  track: MediaStreamTrack;
  width: number;
  height: number;
  stop: () => void;
}

/** The screen with the camera in a circle at the bottom left, as one video track. */
export function composeCamera(screen: MediaStreamTrack, camera: MediaStreamTrack, mirror = true): Composed {
  const a = api();
  if (!a) throw new Error("This browser can't add the camera to a screen recording.");
  const s = screen.getSettings();
  const scale = Math.min(1, 1920 / (s.width || 1920));
  const W = Math.round(((s.width || 1920) * scale) / 2) * 2;
  const H = Math.round(((s.height || 1080) * scale) / 2) * 2;
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext("2d")!;
  const out = new a.Generator({ kind: "video" });
  const writer = out.writable.getWriter();
  const screenReader = new a.Processor({ track: screen }).readable.getReader();
  const cameraReader = new a.Processor({ track: camera }).readable.getReader();
  // The newest screen frame; the screen only sends one when something on it changes.
  const state: { latest: VideoFrame | null } = { latest: null };
  let live = true;

  void (async () => {
    while (live) {
      const { done, value } = await screenReader.read().catch(() => ({ done: true, value: undefined }));
      if (done || !value) break;
      state.latest?.close();
      state.latest = value;
    }
  })();

  void (async () => {
    while (live) {
      const { done, value: cam } = await cameraReader.read().catch(() => ({ done: true, value: undefined }));
      if (done || !cam) break;
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, W, H);
      const shot = state.latest;
      if (shot) {
        // Fit the screen frame (a shared window can change size mid-recording).
        const fw = shot.displayWidth;
        const fh = shot.displayHeight;
        const k = Math.min(W / fw, H / fh);
        ctx.drawImage(shot, (W - fw * k) / 2, (H - fh * k) / 2, fw * k, fh * k);
      }
      const short = Math.min(W, H);
      const d = Math.round(short * 0.22);
      const m = Math.round(short * 0.035);
      const x = m;
      const y = H - d - m;
      const side = Math.min(cam.displayWidth, cam.displayHeight);
      ctx.save();
      ctx.beginPath();
      ctx.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2);
      ctx.clip();
      if (mirror) {
        ctx.translate(x + d, y);
        ctx.scale(-1, 1);
        ctx.drawImage(cam, (cam.displayWidth - side) / 2, (cam.displayHeight - side) / 2, side, side, 0, 0, d, d);
      } else {
        ctx.drawImage(cam, (cam.displayWidth - side) / 2, (cam.displayHeight - side) / 2, side, side, x, y, d, d);
      }
      ctx.restore();
      ctx.beginPath();
      ctx.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2);
      ctx.lineWidth = Math.max(2, Math.round(short * 0.004));
      ctx.strokeStyle = "rgba(255,255,255,0.85)";
      ctx.stroke();
      const frame = new VideoFrame(canvas, { timestamp: cam.timestamp });
      cam.close();
      await writer.write(frame).catch(() => frame.close());
    }
  })();

  return {
    track: out,
    width: W,
    height: H,
    stop: () => {
      live = false;
      void screenReader.cancel().catch(() => {});
      void cameraReader.cancel().catch(() => {});
      state.latest?.close();
      state.latest = null;
      void writer.close().catch(() => {});
      out.stop();
    },
  };
}
