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

/** A token this far below its entry price has collapsed: down more than 90%. */
const COLLAPSED = 0.1;
export const isCollapsed = (price: number, start: number) => price < start * COLLAPSED;
/** Below half its entry price, a called token is sampled more often, in case it's about to die. */
export const isFalling = (price: number, start: number) => price < start / 2;


/** USD to the program's fixed-point price. */
export function toOnChain(usd: number): bigint {
  return BigInt(Math.round(usd * PRICE_SCALE));
}

/** Samples survive a restart, so a deploy in the middle of a window doesn't leave a gap in a call's prices. */
export class SampleStore {
  private db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(
      `PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS samples (mint TEXT, ts INTEGER, price REAL, PRIMARY KEY (mint, ts));
      CREATE TABLE IF NOT EXISTS disputed (mint TEXT, ts INTEGER, price REAL, PRIMARY KEY (mint, ts))`,
    );
  }
  add(mint: string, ts: number, price: number) {
    this.db.prepare("INSERT OR REPLACE INTO samples VALUES (?, ?, ?)").run(mint, ts, price);
  }
  /**
   * The higher of two prices too far apart to use in a TWAP, as happens while a pool drains. If even that is down more
   * than 90%, both sources say the token collapsed.
   */
  dispute(mint: string, ts: number, price: number) {
    this.db.prepare("INSERT OR REPLACE INTO disputed VALUES (?, ?, ?)").run(mint, ts, price);
  }
  /** Agreed and disputed prices, oldest first. Only for telling whether a token collapsed. */
  evidence(mint: string, from: number, to: number): Sample[] {
    return this.db.prepare(`SELECT ts, price FROM samples WHERE mint = ?1 AND ts BETWEEN ?2 AND ?3
      UNION ALL SELECT ts, price FROM disputed WHERE mint = ?1 AND ts BETWEEN ?2 AND ?3 ORDER BY ts`).all(mint, from, to) as Sample[];
  }
  /** The newest `count` of those. */
  last(mint: string, from: number, to: number, count: number): Sample[] {
    return this.db.prepare(`SELECT ts, price FROM samples WHERE mint = ?1 AND ts BETWEEN ?2 AND ?3
      UNION ALL SELECT ts, price FROM disputed WHERE mint = ?1 AND ts BETWEEN ?2 AND ?3 ORDER BY ts DESC LIMIT ?4`).all(mint, from, to, count) as Sample[];
  }
  range(mint: string, from: number, to: number): Sample[] {
    return this.db
      .prepare("SELECT ts, price FROM samples WHERE mint = ? AND ts BETWEEN ? AND ? ORDER BY ts")
      .all(mint, from, to) as Sample[];
  }
  /** The time of the oldest agreed price for the token. */
  first(mint: string): number | null {
    return (this.db.prepare("SELECT MIN(ts) AS ts FROM samples WHERE mint = ?").get(mint) as { ts: number | null }).ts;
  }
  /** Tokens with agreed prices since `since`. */
  mints(since: number): string[] {
    return (this.db.prepare("SELECT DISTINCT mint FROM samples WHERE ts >= ?").all(since) as { mint: string }[]).map((r) => r.mint);
  }
  prune(before: number) {
    this.db.prepare("DELETE FROM samples WHERE ts < ?").run(before);
    this.db.prepare("DELETE FROM disputed WHERE ts < ?").run(before);
  }
}
