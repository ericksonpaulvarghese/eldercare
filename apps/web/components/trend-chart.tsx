"use client";

// Small line chart for vitals trends (US-25). Plain SVG, rendered on the server.
// One measure per chart (no dual axes); 2px lines, 8px markers with hover tooltips,
// a shaded normal-range band, direct labels on the last point, and a legend for 2+ series.
// The SVG is drawn at the width it is shown at (measured in the browser), so text and
// markers stay the same size on a phone and on a wide screen instead of scaling.

import { useEffect, useRef, useState } from "react";

export interface Series {
  name: string;
  color: string;
  points: { t: string; v: number }[];
}

const DEFAULT_W = 640;
const H = 220;
const PAD = { l: 40, r: 56, t: 12, b: 26 };

export default function TrendChart({ title, unit, series, band, timeZone, days, now }: {
  title: string;
  unit: string;
  series: Series[];
  band?: { min?: number; max?: number };
  timeZone: string;
  days: number;
  /** End of the time axis. Pass it from the server so the browser draws the same chart. */
  now?: number;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(DEFAULT_W);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const all = series.flatMap((s) => s.points);
  const end = now ?? Date.now();
  const start = end - days * 86400000;
  if (!all.length) {
    return (
      <figure className="card">
        <figcaption className="mb-1 font-medium">{title}</figcaption>
        <p className="text-sm text-slate-500">No readings in the last {days} days.</p>
      </figure>
    );
  }
  const values = all.map((p) => p.v).concat(band?.min ?? [], band?.max ?? []);
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  const padV = (hi - lo || hi || 1) * 0.12;
  lo = Math.floor(lo - padV);
  hi = Math.ceil(hi + padV);
  const x = (t: string) => PAD.l + ((new Date(t).getTime() - start) / (end - start)) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  const ticks = [lo, Math.round((lo + hi) / 2), hi];
  const fmtDate = (ms: number) => new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short" }).format(new Date(ms));
  const fmtFull = (t: string) => new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(t));

  return (
    <figure className="card">
      <figcaption className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="font-medium">{title}</span>
        <span className="text-xs text-slate-500">{unit} · last {days} days</span>
        {series.length > 1 && (
          <span className="ml-auto flex gap-3 text-xs text-slate-600">
            {series.map((s) => (
              <span key={s.name} className="flex items-center gap-1">
                <span className="inline-block h-2 w-3 rounded-sm" style={{ background: s.color }} />
                {s.name}
              </span>
            ))}
          </span>
        )}
      </figcaption>
      <div ref={frame} className="w-full">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} className="block" role="img" aria-label={`${title} trend`}>
        {band && (band.min !== undefined || band.max !== undefined) && (
          <rect
            x={PAD.l}
            width={W - PAD.l - PAD.r}
            y={y(Math.min(band.max ?? hi, hi))}
            height={y(Math.max(band.min ?? lo, lo)) - y(Math.min(band.max ?? hi, hi))}
            fill="#2f8f74"
            opacity={0.08}
          >
            <title>{`Normal range ${band.min ?? "-"} to ${band.max ?? "-"} ${unit}`}</title>
          </rect>
        )}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke="#e2e8f0" strokeWidth={1} />
            <text x={PAD.l - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill="#64748b">{t}</text>
          </g>
        ))}
        {[start, (start + end) / 2, end].map((ms, i) => (
          <text key={ms} x={PAD.l + (i / 2) * (W - PAD.l - PAD.r)} y={H - 6} fontSize={11} fill="#64748b"
            textAnchor={i === 0 ? "start" : i === 2 ? "end" : "middle"}>{fmtDate(ms)}</text>
        ))}
        {series.map((s) => {
          const pts = [...s.points].sort((a, b) => a.t.localeCompare(b.t));
          const last = pts[pts.length - 1];
          return (
            <g key={s.name}>
              <polyline fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round"
                points={pts.map((p) => `${x(p.t)},${y(p.v)}`).join(" ")} />
              {pts.map((p) => (
                <g key={p.t}>
                  <circle cx={x(p.t)} cy={y(p.v)} r={4} fill={s.color} stroke="#fff" strokeWidth={2} />
                  <circle cx={x(p.t)} cy={y(p.v)} r={10} fill="transparent">
                    <title>{`${s.name}: ${p.v} ${unit}\n${fmtFull(p.t)}`}</title>
                  </circle>
                </g>
              ))}
              {last && (
                <text x={x(last.t) + 8} y={y(last.v) + 4} fontSize={11} fill="#334155">{last.v}</text>
              )}
            </g>
          );
        })}
      </svg>
      </div>
      <details className="mt-2 text-xs text-slate-600">
        <summary className="cursor-pointer">Show as table</summary>
        <table className="mt-2 w-full text-left">
          <thead><tr><th className="py-1">When</th>{series.map((s) => <th key={s.name} className="py-1">{s.name}</th>)}</tr></thead>
          <tbody>
            {[...new Set(all.map((p) => p.t))].sort().reverse().map((t) => (
              <tr key={t} className="border-t border-slate-100">
                <td className="py-1">{fmtFull(t)}</td>
                {series.map((s) => <td key={s.name} className="py-1">{s.points.find((p) => p.t === t)?.v ?? "-"}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
