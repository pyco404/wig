import type { SideName } from "@wig/client";
import type { Position, Round } from "./types";

export const winner = (r: Round): SideName | null =>
  r.status === "upWon" ? "up" : r.status === "downWon" ? "down" : null;
export const isFinal = (r: Round) => r.status !== "open" && r.status !== "locked";
export const other = (s: SideName): SideName => (s === "up" ? "down" : "up");
export const movePct = (r: Round) => (r.startPrice ? (r.endPrice / r.startPrice - 1) * 100 : 0);

/** Profit or loss of a finished position, without boost. Zero for refunds, null while running. */
export function profit(p: Position, r: Round | undefined): bigint | null {
  if (p.claimed) return p.payout - p.stake;
  // The round account only closes once every payout is claimed, so an unclaimed leftover lost its whole stake.
  if (!r) return -p.stake;
  if (!isFinal(r)) return null;
  const won = winner(r);
  if (!won) return 0n;
  return p.side === won ? (p.atRisk * r.atRisk[other(won)]) / r.atRisk[won] : -p.atRisk;
}
