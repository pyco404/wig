import { wigValue, winFee, type SideName } from "@wig/client";
import type { Position, Round } from "./types";

export const winner = (r: Round): SideName | null =>
  r.status === "upWon" ? "up" : r.status === "downWon" ? "down" : null;
export const isFinal = (r: Round) => r.status !== "open" && r.status !== "locked";
export const other = (s: SideName): SideName => (s === "up" ? "down" : "up");
export const movePct = (r: Round) => (r.startPrice ? (r.endPrice / r.startPrice - 1) * 100 : 0);

/** A position's winnings if its side wins with the pool as it is now, before and after the win fee. */
export function winnings(p: Position, r: Round): { fee: bigint; net: bigint } {
  const mine = r.atRisk[p.side];
  const gross = mine ? (p.atRisk * r.atRisk[other(p.side)]) / mine : 0n;
  const fee = winFee(gross, r.winFeeBps);
  return { fee, net: gross - fee };
}

/** Profit or loss of a finished position, after the win fee and without boost. Zero for refunds, null while running. */
export function profit(p: Position, r: Round | undefined): bigint | null {
  if (p.claimed) return p.payout - p.stake;
  // The round account only closes once every payout is claimed, so an unclaimed leftover lost its whole stake.
  if (!r) return -p.stake;
  if (!isFinal(r)) return null;
  const won = winner(r);
  if (!won) return 0n;
  return p.side === won ? winnings(p, r).net : -p.atRisk;
}

/** Raw $WIG a claim would pay: the share of the pot, limited by the cap's remaining value. Mirrors claim_boost. */
export function boostPayout(b: {
  eligible: bigint; total: bigint; pot: bigint; room: bigint; wigPrice: bigint; decimals: number;
}): bigint {
  if (b.total <= 0n || b.room <= 0n) return 0n;
  const share = (b.eligible * b.pot) / b.total;
  const value = wigValue(share, b.wigPrice, b.decimals);
  return value > b.room ? (share * b.room) / value : share;
}
