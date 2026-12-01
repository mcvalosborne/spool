"use client";

import { useState, type PointerEvent } from "react";
import { formatDuration } from "@/lib/format";

interface Props {
  /** sessions that watched each bucket, in timeline order */
  buckets: number[];
  bucketSec: number;
  sessions: number;
  durationSec: number;
  markers: Array<{ id: string; atSec: number; label: string }>;
}

/** Share of viewers who watched each moment, as an area over the timeline. Dots are comments. */
export function RetentionChart({
  buckets,
  bucketSec,
  sessions,
  durationSec,
  markers,
}: Props) {
  const [hover, setHover] = useState<number | null>(null);
  const n = buckets.length;
  const pct = buckets.map((b) =>
    sessions > 0 ? Math.min(100, (b / sessions) * 100) : 0,
  );
  const x = (i: number) => ((i + 0.5) / n) * 100;
  const y = (v: number) => 100 - v;

  const first = pct[0] ?? 0;
  const last = pct[n - 1] ?? 0;
  const line = [
    `M0 ${y(first)}`,
    ...pct.map((v, i) => `L${x(i).toFixed(2)} ${y(v).toFixed(2)}`),
    `L100 ${y(last)}`,
  ].join(" ");
  const area = `${line} L100 100 L0 100 Z`;

  let dropAt = -1;
  let dropBy = 0;
  for (let i = 1; i < n; i++) {
    const d = (pct[i - 1] ?? 0) - (pct[i] ?? 0);
    if (d > dropBy + 1e-9) {
      dropBy = d;
      dropAt = i;
    }
  }

  function onMove(e: PointerEvent<SVGSVGElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(
      0.999999,
      Math.max(0, (e.clientX - box.left) / box.width),
    );
    setHover(Math.floor(ratio * n));
  }

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) =>
    formatDuration(durationSec * f),
  );
  const summary =
    `Share of ${sessions} ${sessions === 1 ? "view" : "views"} still watching across the video: ` +
    `${Math.round(first)}% at the start, ${Math.round(pct[Math.floor(n / 2)] ?? 0)}% at the middle, ${Math.round(last)}% at the end.`;

  return (
    <div>
      <div className="chart">
        <div className="chart-y" aria-hidden="true">
          <span>100%</span>
          <span>50%</span>
          <span>0%</span>
        </div>
        <div className="chart-plot">
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            role="img"
            aria-label={summary}
            onPointerMove={onMove}
            onPointerDown={onMove}
            onPointerLeave={() => setHover(null)}
          >
            {[0, 50, 100].map((g) => (
              <line
                key={g}
                x1="0"
                x2="100"
                y1={g}
                y2={g}
                stroke="var(--hairline)"
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            <path d={area} fill="var(--blue)" fillOpacity="0.18" />
            <path
              d={line}
              fill="none"
              stroke="var(--blue-text)"
              strokeWidth="2"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            {dropAt > 0 && (
              <line
                x1={(dropAt / n) * 100}
                x2={(dropAt / n) * 100}
                y1="0"
                y2="100"
                stroke="var(--accent)"
                strokeWidth="2"
                strokeDasharray="4 4"
                vectorEffect="non-scaling-stroke"
              />
            )}
            {hover !== null && (
              <line
                x1={x(hover)}
                x2={x(hover)}
                y1="0"
                y2="100"
                stroke="var(--muted)"
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>
          {hover !== null && (
            <div
              className="chart-tip"
              style={{ left: `${Math.min(88, Math.max(12, x(hover)))}%` }}
            >
              {formatDuration(hover * bucketSec)} ·{" "}
              {Math.round(pct[hover] ?? 0)}% watching
            </div>
          )}
          {markers.map((m) => (
            <span
              key={m.id}
              className="chart-marker"
              style={{
                left: `${Math.min(100, (m.atSec / durationSec) * 100)}%`,
              }}
              title={m.label}
            />
          ))}
        </div>
        <div className="chart-x" aria-hidden="true">
          {ticks.map((t, i) => (
            <span key={i}>{t}</span>
          ))}
        </div>
      </div>
      <p className="muted small" style={{ marginTop: 12 }}>
        {dropAt > 0
          ? `Biggest drop: ${Math.round(dropBy)} points at ${formatDuration(dropAt * bucketSec)} (dashed line). That is usually the moment to tighten.`
          : "No drop-off yet: everyone who started is still counted at each point."}
      </p>
    </div>
  );
}
