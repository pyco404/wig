import { wigValue } from "@wig/client";
import type { Call, CurvePoint } from "./types";

/** A finished call's profit: what came back less the stake. Zero for refunds and voids, null while open. */
export const profit = (c: Call): bigint | null => (c.status === "open" ? null : c.paid - c.stake);

/** What a call returns: if it hits, the part not at risk plus at-risk times the multiplier; if it misses, the part not at risk. */
export function outcomes(stake: bigint, risk: number, multiplier: number) {
  const atRisk = (stake * BigInt(risk)) / 100n;
  const payout = (atRisk * BigInt(Math.floor(multiplier * 10_000))) / 10_000n;
  return { atRisk, payout, hit: stake - atRisk + payout, miss: stake - atRisk };
}

/**
 * The slider between the keeper's points: `at` runs from 0 to points.length - 1. Targets and chances are interpolated in
 * logs, as the odds are. The quote the keeper signs is worked out again from the exact target.
 */
export function between(points: CurvePoint[], at: number): CurvePoint & { maxPayoutLamports: bigint } {
  const i = Math.min(points.length - 2, Math.max(0, Math.floor(at)));
  const [a, b] = [points[i], points[i + 1] ?? points[i]];
  const f = Math.min(1, Math.max(0, at - i));
  const log = (x: number, y: number) => Math.exp(Math.log(x) * (1 - f) + Math.log(y) * f);
  const [ma, mb] = [BigInt(a.maxPayout), BigInt(b.maxPayout)];
  return {
    target: log(a.target, b.target), chance: log(a.chance, b.chance), multiplier: Math.floor((a.multiplier * (1 - f) + b.multiplier * f) * 100) / 100,
    maxPayout: (ma < mb ? ma : mb).toString(), maxPayoutLamports: ma < mb ? ma : mb,
  };
}

/** How far a call's price has gone towards its target, 0 to 1. */
export function progress(c: Pick<Call, "entry" | "target">, price: number | null): number {
  if (price === null) return 0;
  const f = Math.log(price / c.entry) / Math.log(c.target / c.entry);
  return Math.min(1, Math.max(0, f));
}

/** What a win counts for when the pot is shared: up to the value of the $WIG held, times the multiplier in percent. */
export const boostWeight = (win: bigint, wigValue: bigint, multiplier: number) => ((win < wigValue ? win : wigValue) * BigInt(multiplier)) / 100n;

/** "1.5x" */
export const times = (multiplier: number) => `${multiplier / 100}x`;

/** Raw $WIG a claim would pay: the share of the pot, up to `ratioBps` of the payout and what's left of the wallet's cap. Mirrors claim_boost. */
export function boostPayout(b: {
  win: bigint; ratioBps: number; weight: bigint; total: bigint; pot: bigint; room: bigint; wigPrice: bigint; decimals: number;
}): bigint {
  const most = (b.win * BigInt(b.ratioBps)) / 10_000n;
  const limit = most < b.room ? most : b.room;
  if (b.total <= 0n || limit <= 0n) return 0n;
  const share = (b.weight * b.pot) / b.total;
  const value = wigValue(share, b.wigPrice, b.decimals);
  return value > limit ? (share * limit) / value : share;
}

/** "14:05", or "Tue 14:05" when it isn't today. */
export function clock(ts: number): string {
  const d = new Date(ts * 1000);
  const time = d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString("en-US", { weekday: "short" })} ${time}`;
}
