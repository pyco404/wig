"use client";
import { useEffect, useRef, useState } from "react";
import { usd } from "@/lib/format";

type Point = { t: number; p: number };
const H = 240;
const PAD = { top: 12, right: 84, bottom: 24, left: 4 };

const label = (t: number, long: boolean) =>
  new Date(t * 1000).toLocaleString("en-US", long ? { month: "short", day: "numeric" } : { hour: "2-digit", minute: "2-digit", hour12: false });

/** A dashed reference line across the chart, such as a call's target. */
export type Level = { price: number; label: string; tone: "ink" | "up" | "down" };

/** Price history as a single line, with dashed reference lines. */
export function PriceChart({ points, levels = [], symbol }: { points: Point[]; levels?: Level[]; symbol: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    o.observe(box.current!);
    return () => o.disconnect();
  }, []);

  const [t0, t1] = [points[0].t, points[points.length - 1].t];
  const values = points.map((p) => p.p);
  // Keep reference lines in view, unless one is so far off that it would flatten the price.
  const [min, max] = [Math.min(...values), Math.max(...values)];
  const range = max - min || max * 0.02;
  const shown = levels.filter((l) => l.price > min - 3 * range && l.price < max + 3 * range);
  const lo = Math.min(min, ...shown.map((l) => l.price)) - range * 0.06;
  const hi = Math.max(max, ...shown.map((l) => l.price)) + range * 0.06;
  const right = Math.max(width - PAD.right, 1);
  const x = (t: number) => PAD.left + ((t - t0) / (t1 - t0 || 1)) * (right - PAD.left);
  const y = (p: number) => PAD.top + (1 - (p - lo) / (hi - lo)) * (H - PAD.top - PAD.bottom);
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)} ${y(p.p).toFixed(1)}`).join("");
  const long = t1 - t0 > 3 * 86400;
  const ticks = [0.08, 0.36, 0.64, 0.92].map((f) => lo + f * (hi - lo));
  const last = points[points.length - 1];
  const hover = at === null ? null : points[Math.min(at, points.length - 1)];

  const move = (clientX: number) => {
    const px = clientX - box.current!.getBoundingClientRect().left;
    const t = t0 + ((px - PAD.left) / (right - PAD.left)) * (t1 - t0);
    let best = 0;
    points.forEach((p, i) => { if (Math.abs(p.t - t) < Math.abs(points[best].t - t)) best = i; });
    setAt(best);
  };

  return (
    <div ref={box} className="relative touch-pan-y" style={{ height: H }} tabIndex={0} role="group"
      aria-label={`${symbol} price chart, from ${usd(points[0].p)} to ${usd(last.p)}. Use the arrow keys to read values.`}
      onPointerMove={(e) => move(e.clientX)} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}
      onKeyDown={(e) => {
        const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
        if (!step) return;
        e.preventDefault();
        setAt((i) => Math.max(0, Math.min(points.length - 1, (i ?? points.length - 1) + step)));
      }}>
      {width > 0 && (
        <svg width={width} height={H} aria-hidden className="num text-xs">
          {ticks.map((p) => (
            <g key={p}>
              <line x1={PAD.left} x2={right} y1={y(p)} y2={y(p)} stroke="var(--color-line)" />
              <text x={right + 8} y={y(p) + 4} fill="var(--color-muted)">{usd(p)}</text>
            </g>
          ))}
          {[0, 0.5, 1].map((f) => (
            <text key={f} x={PAD.left + f * (right - PAD.left)} y={H - 6} fill="var(--color-muted)"
              textAnchor={f === 0 ? "start" : f === 1 ? "end" : "middle"}>{label(t0 + f * (t1 - t0), long)}</text>
          ))}
          <path d={`${line}L${x(t1)} ${H - PAD.bottom}L${x(t0)} ${H - PAD.bottom}Z`} fill="var(--color-accent)" opacity={0.08} />
          {shown.map((l) => (
            <g key={l.label}>
              <line x1={PAD.left} x2={right} y1={y(l.price)} y2={y(l.price)} stroke={`var(--color-${l.tone})`} strokeDasharray="4 4" opacity={0.8} />
              <text x={PAD.left + 4} y={y(l.price) + (l.price >= points[points.length - 1].p ? -6 : 14)} fill={`var(--color-${l.tone})`}>{l.label} {usd(l.price)}</text>
            </g>
          ))}
          <path d={line} fill="none" stroke="var(--color-accent)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={x((hover ?? last).t)} cy={y((hover ?? last).p)} r={4} fill="var(--color-accent)" stroke="var(--color-panel)" strokeWidth={2} />
          {hover && <line x1={x(hover.t)} x2={x(hover.t)} y1={PAD.top} y2={H - PAD.bottom} stroke="var(--color-muted)" opacity={0.6} />}
        </svg>
      )}
      {hover && (
        <div role="status" className="num pointer-events-none absolute top-1 rounded-lg border border-line bg-bg px-2.5 py-1.5 text-xs whitespace-nowrap"
          style={x(hover.t) > width / 2 ? { right: width - x(hover.t) + 10 } : { left: x(hover.t) + 10 }}>
          <span className="block text-ink">{usd(hover.p)}</span>
          <span className="block text-muted">{new Date(hover.t * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })}</span>
        </div>
      )}
    </div>
  );
}
