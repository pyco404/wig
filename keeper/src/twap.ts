import { DatabaseSync } from "node:sqlite";
import { PRICE_SCALE } from "@wig/client";

export type Sample = { ts: number; price: number };

/**
 * Time-weighted average over [end - window, end]. Each sample holds until the next one.
 * Returns null when there are too few samples, or a gap too long, to trust the result.
 */
export function twap(samples: Sample[], end: number, window: number, sampleSeconds: number): number | null {
  const start = end - window;
  const inside = samples.filter((s) => s.ts >= start && s.ts <= end).sort((a, b) => a.ts - b.ts);
  if (inside.length < Math.max(2, Math.floor(window / sampleSeconds / 3))) return null;
  let sum = 0;
  let longestGap = 0;
  for (let i = 0; i < inside.length; i++) {
    // The first sample also covers the time before it.
    const from = i === 0 ? start : inside[i].ts;
    const to = i + 1 < inside.length ? inside[i + 1].ts : end;
    longestGap = Math.max(longestGap, to - from);
    sum += inside[i].price * (to - from);
  }
  return longestGap > window / 2 ? null : sum / window;
}

/** One sample from several sources: their average, or null if any is missing or they disagree. */
export function combine(prices: (number | undefined)[], maxDeviation: number): number | null {
  if (!prices.length || prices.some((p) => !p || !Number.isFinite(p) || p <= 0)) return null;
  const v = prices as number[];
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  return (Math.max(...v) - Math.min(...v)) / mean > maxDeviation ? null : mean;
}

/** USD to the program's fixed-point price. */
export function toOnChain(usd: number): bigint {
  return BigInt(Math.round(usd * PRICE_SCALE));
}

/** Samples survive a restart, so a deploy in the middle of a window doesn't void a round. */
export class SampleStore {
  private db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(
      "PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS samples (mint TEXT, ts INTEGER, price REAL, PRIMARY KEY (mint, ts))",
    );
  }
  add(mint: string, ts: number, price: number) {
    this.db.prepare("INSERT OR REPLACE INTO samples VALUES (?, ?, ?)").run(mint, ts, price);
  }
  range(mint: string, from: number, to: number): Sample[] {
    return this.db
      .prepare("SELECT ts, price FROM samples WHERE mint = ? AND ts BETWEEN ? AND ? ORDER BY ts")
      .all(mint, from, to) as Sample[];
  }
  prune(before: number) {
    this.db.prepare("DELETE FROM samples WHERE ts < ?").run(before);
  }
}
