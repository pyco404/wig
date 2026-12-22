import { DatabaseSync } from "node:sqlite";
import type { SampleStore } from "./twap";

/** 5-minute bars: the mean of the prices sampled in each, or a backfilled TWAP. */
export const BAR = 300;
/** A bar with no sample keeps the last price for at most this long, as a token with no trades has the same price. */
const FILL = 6 * BAR;
/** A backfill whose first price comes at least this long after where it was asked to start has found the token's start. */
const BORN_SLACK = 3600;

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
    this.db.exec(`PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS bars (mint TEXT, ts INTEGER, price REAL, PRIMARY KEY (mint, ts));
      CREATE TABLE IF NOT EXISTS born (mint TEXT PRIMARY KEY, ts INTEGER NOT NULL)`);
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
        // History that starts well inside what was asked for starts where the token's pool did.
        const first = Math.min(...rows.filter((r) => r.price > 0).map((r) => r.ts));
        if (first > now - hours * 3600 + BORN_SLACK) this.db.prepare("INSERT OR IGNORE INTO born VALUES (?, ?)").run(mint, first);
      })
      .finally(() => this.filling.delete(mint));
    this.filling.set(mint, job);
    return job;
  }

  /** When the token's price history begins, if a backfill has seen it begin: its first bar's time. */
  born(mint: string): number | null {
    return (this.db.prepare("SELECT ts FROM born WHERE mint = ?").get(mint) as { ts: number } | undefined)?.ts ?? null;
  }

  /** Tokens whose price history began after `since`. */
  bornSince(since: number): { mint: string; ts: number }[] {
    return this.db.prepare("SELECT mint, ts FROM born WHERE ts > ?").all(since) as { mint: string; ts: number }[];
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
