import { EXPIRIES, lossOf, moveFactor, wigValue, winFee, winOf, type SideName } from "@wig/client";
import type { Position, Round, Token } from "./types";

/** The 15s expiry only exists in the short-rounds build used on localnet. */
const EXTRA = process.env.NEXT_PUBLIC_CLUSTER === "localnet" ? [15] : [];
/** The expiries a token gets. */
export const expiriesOf = (t?: Token): number[] => [...EXTRA, ...EXPIRIES[t?.category ?? "new"]];

export const winner = (r: Round): SideName | null =>
  r.status === "upWon" ? "up" : r.status === "downWon" ? "down" : null;
export const isFinal = (r: Round) => r.status !== "open" && r.status !== "locked";
export const other = (s: SideName): SideName => (s === "up" ? "down" : "up");
export const movePct = (r: Round) => (r.startPrice ? (r.endPrice / r.startPrice - 1) * 100 : 0);

/** A position's winnings if its side wins with the pool as it is now and the price goes `factor` of the way to the cap. */
export function winnings(p: Position, r: Round, factor: bigint): { gross: bigint; fee: bigint; net: bigint } {
  const gross = winOf(p.atRisk, r.atRisk[p.side], r.atRisk[other(p.side)], factor);
  const fee = winFee(gross, r.winFeeBps);
  return { gross, fee, net: gross - fee };
}

/** The price moves that win the most, in percent. Equal in logs: -50% goes with +100%. */
export const capMoves = (bps: number): Record<SideName, number> => ({ up: bps / 100, down: (10_000 / (10_000 + bps) - 1) * 100 });

/** An example on the way there: a quarter of the cap's Up move, either way. That's 25% when the cap is +100%. */
export function exampleMove(bps: number, side: SideName): { pct: number; factor: bigint } {
  const step = Math.round(bps / 4);
  return { pct: (side === "up" ? step : -step) / 100, factor: moveFactor(10_000n, BigInt(side === "up" ? 10_000 + step : 10_000 - step), bps) };
}

/** Profit or loss of a finished position, after the win fee and without boost. Zero for refunds, null while running. */
export function profit(p: Position, r: Round | undefined): bigint | null {
  if (p.claimed) return p.payout - p.stake;
  // The round account only closes once every payout is claimed, so an unclaimed leftover lost its whole stake.
  if (!r) return -p.stake;
  if (!isFinal(r)) return null;
  const won = winner(r);
  if (!won) return 0n;
  return p.side === won ? winnings(p, r, r.factor).net : -lossOf(p.atRisk, r.factor);
}

/** What a win counts for when the pot is shared: up to the value of the $WIG held, times the multiplier in percent. */
export const boostWeight = (win: bigint, wigValue: bigint, multiplier: number) => ((win < wigValue ? win : wigValue) * BigInt(multiplier)) / 100n;

/** "1.5x" */
export const times = (multiplier: number) => `${multiplier / 100}x`;

/** Raw $WIG a claim would pay: the share of the pot, up to `ratioBps` of the win and what's left of the wallet's cap. Mirrors claim_boost. */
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
