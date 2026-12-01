import type { Caption } from "./videos";

function stamp(sec: number): string {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(ms % 1000, 3)}`;
}

/** Cue text is plain: tags and the cue arrow are escaped so nothing in a transcript can style or break the file. */
function escapeCue(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function toWebVtt(captions: readonly Caption[]): string {
  const lines = ["WEBVTT", ""];
  captions.forEach(([start, end, text], i) => {
    if (end <= start || !text) return;
    lines.push(String(i + 1), `${stamp(start)} --> ${stamp(end)}`, escapeCue(text), "");
  });
  return lines.join("\n");
}
