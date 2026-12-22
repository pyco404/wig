import { DatabaseSync } from "node:sqlite";
import type { SampleStore } from "./twap";

/** 5-minute bars: the mean of the prices sampled in each, or a backfilled TWAP. */
export const BAR = 300;
/** A bar with no sample keeps the last price for at most this long, as a token with no trades has the same price. */
const FILL = 6 * BAR;

/** Prices on a 5-minute grid ending at `end`, oldest first. NaN where unknown. */
export type Bars = { end: number; prices: Float64Array };

export type Backfill = (mint: string, from: number, to: number) => Promise<{ ts: number; price: number }[]>;

/** The keeper's own samples as 5-minute bars, topped up from a backfill source where it hasn't watched long enough. */
export class PriceHistory {
  private db: DatabaseSync;
  private filling = new Map<string, Promise<void>>();
  private tried = new Map<string, number>();
  constructor(path: string, private samples: SampleStore, private backfill: Backfill | null) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS bars (mint TEXT, ts INTEGER, price REAL, PRIMARY KEY (mint, ts))`);
  }

  /** `count` bars ending at the last full bar before `now`. */
  bars(mint: string, now: number, count: number): Bars {
    const end = Math.floor(now / BAR) * BAR;
    const from = end - count * BAR;
    const prices = new Float64Array(count).fill(NaN);
    const stored = this.db.prepare("SELECT ts, price FROM bars WHERE mint = ? AND ts > ? AND ts <= ?").all(mint, from, end) as { ts: number; price: number }[];
    for (const b of stored) prices[(b.ts - from) / BAR - 1] = b.price;
    // Own samples win over the backfill: bar i covers (from + i·BAR, from + (i+1)·BAR].
    const sums = new Float64Array(count), counts = new Uint32Array(count);
    for (const s of this.samples.range(mint, from + 1, end)) {
      const i = Math.ceil((s.ts - from) / BAR) - 1;
      sums[i] += s.price;
      counts[i]++;
    }
    let last = NaN, lastAt = -Infinity;
    for (let i = 0; i < count; i++) {
      if (counts[i]) prices[i] = sums[i] / counts[i];
      if (Number.isFinite(prices[i])) { last = prices[i]; lastAt = i; }
      else if ((i - lastAt) * BAR <= FILL) prices[i] = last;
    }
    return { end, prices };
  }

  /** How many of the last `count` bars are known. */
  coverage(mint: string, now: number, count: number) {
    return this.bars(mint, now, count).prices.filter(Number.isFinite).length / count;
  }

  /** Backfills a token's last `hours` if fewer than 90% of its bars are known. Tried at most every 10 minutes per token. */
  async ensure(mint: string, now: number, hours: number): Promise<void> {
    const count = (hours * 3600) / BAR;
    if (!this.backfill || this.coverage(mint, now, count) >= 0.9) return;
    if (now - (this.tried.get(mint) ?? 0) < 600) return this.filling.get(mint);
    this.tried.set(mint, now);
    const job = this.backfill(mint, now - hours * 3600, now)
      .then((rows) => {
        const put = this.db.prepare("INSERT OR IGNORE INTO bars VALUES (?, ?, ?)");
        for (const r of rows) if (r.price > 0) put.run(mint, r.ts, r.price);
      })
      .finally(() => this.filling.delete(mint));
    this.filling.set(mint, job);
    return job;
  }

  /** Whether a backfill of the token has been tried and finished. */
  backfilled(mint: string): boolean {
    return this.tried.has(mint) && !this.filling.has(mint);
  }

  /** The time of the oldest price known for the token, from bars or samples. */
  oldest(mint: string): number | null {
    const bar = this.db.prepare("SELECT MIN(ts) AS ts FROM bars WHERE mint = ?").get(mint) as { ts: number | null };
    const sample = this.samples.first(mint);
    const all = [bar.ts, sample].filter((t): t is number => t !== null);
    return all.length ? Math.min(...all) : null;
  }

  prune(before: number) {
    this.db.prepare("DELETE FROM bars WHERE ts < ?").run(before);
  }
}

/** 5-minute log returns between consecutive known bars. */
export function returns(prices: Float64Array): number[] {
  const out: number[] = [];
  for (let i = 1; i < prices.length; i++) {
    if (Number.isFinite(prices[i]) && Number.isFinite(prices[i - 1]) && prices[i] > 0 && prices[i - 1] > 0) out.push(Math.log(prices[i] / prices[i - 1]));
  }
  return out;
}
