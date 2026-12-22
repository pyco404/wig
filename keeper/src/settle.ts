import { isCollapsed, type Sample, twap } from "./twap";

/** What a call needs to know to be judged. Prices in USD, times in seconds. */
export type CallTerms = { side: "up" | "down"; entry: number; target: number; placedTs: number; deadlineTs: number };

export type Rules = {
  /** The TWAP a hit is measured by, and how often the price is sampled. */
  twapWindow: number;
  sampleSeconds: number;
  /** A hit counts from this long after the call. */
  minHitDelay: number;
  /** Without agreed prices for longer than this during a call, and no hit, it's refunded. */
  maxGap: number;
  /** A collapsed token whose prices stopped this long ago is dead. */
  deadAfter: number;
};

export const DEFAULT_RULES: Rules = { twapWindow: 300, sampleSeconds: 10, minHitDelay: 900, maxGap: 600, deadAfter: 60 };

export type Verdict =
  | { kind: "wait" }
  | { kind: "hit"; at: number; why: "target" | "collapse" }
  | { kind: "miss"; why: "deadline" | "collapse" }
  | { kind: "refund"; why: string };

const reached = (c: CallTerms, price: number) => (c.side === "up" ? price >= c.target : price <= c.target);

/** How many samples in a row have to show a collapse. One could be a glitch. */
const CONFIRMATIONS = 2;

/**
 * When a token collapsed during the call, if it did: its latest prices, agreed or disputed, are all more than 90% below
 * the entry, at least `CONFIRMATIONS` of them, and none has come since `deadAfter`. The time is the first of that run.
 */
export function collapseTime(c: CallTerms, evidence: Sample[], now: number, r: Rules): number | null {
  const during = evidence.filter((s) => s.ts >= c.placedTs && s.ts <= Math.min(now, c.deadlineTs));
  let first = during.length;
  while (first > 0 && isCollapsed(during[first - 1].price, c.entry)) first--;
  if (during.length - first < CONFIRMATIONS) return null;
  const latest = evidence.at(-1)!;
  if (now - latest.ts < r.deadAfter || !isCollapsed(latest.price, c.entry)) return null;
  return during[first].ts;
}

/**
 * Decides a call from the prices seen while it ran.
 * - Hit: the 5-minute TWAP of agreed prices reached the target, at least 15 minutes after the call and by the deadline.
 * - Collapse: the token fell more than 90% from the entry and its prices stopped. Down hits, Up misses.
 * - Refund: prices went missing for longer than `maxGap` without a collapse, so a hit could have gone unseen.
 * - Miss: the deadline passed with prices throughout and no hit.
 * `samples` are agreed prices; `evidence` adds disputed ones, used only to tell a collapse.
 */
export function judge(c: CallTerms, samples: Sample[], evidence: Sample[], now: number, r: Rules = DEFAULT_RULES): Verdict {
  const earliest = c.placedTs + r.minHitDelay;
  const until = Math.min(now, c.deadlineTs);
  for (const s of samples) {
    if (s.ts < earliest || s.ts > until) continue;
    const value = twap(samples, s.ts, r.twapWindow, r.sampleSeconds);
    if (value !== null && reached(c, value)) return { kind: "hit", at: s.ts, why: "target" };
  }
  const dead = collapseTime(c, evidence, now, r);
  if (dead !== null) {
    if (c.side === "down") {
      // A hit can't count before the minimum delay, so a rug in the first 15 minutes counts at that point.
      const at = Math.max(dead, earliest);
      return at <= now && at <= c.deadlineTs ? { kind: "hit", at, why: "collapse" } : { kind: "wait" };
    }
    if (now >= c.deadlineTs) return { kind: "miss", why: "collapse" };
  }
  // Wait for the last TWAP window to fill in before deciding there was no hit.
  if (now < c.deadlineTs + r.sampleSeconds) return { kind: "wait" };
  const gap = longestGap(samples, c.placedTs, c.deadlineTs);
  if (gap > r.maxGap) return dead !== null ? { kind: "miss", why: "collapse" } : { kind: "refund", why: `no prices for ${Math.round(gap / 60)} minutes` };
  return { kind: "miss", why: "deadline" };
}

/** The longest stretch of [from, to] without a sample. */
export function longestGap(samples: Sample[], from: number, to: number): number {
  let last = from;
  let gap = 0;
  for (const s of samples) {
    if (s.ts < from) continue;
    if (s.ts > to) break;
    gap = Math.max(gap, s.ts - last);
    last = s.ts;
  }
  return Math.max(gap, to - last);
}
