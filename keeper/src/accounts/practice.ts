import { estimateWin, type RoundAccount, variant, winFee, type SideName, type StatusName } from "@wig/client";
import type { PracticeCall } from "./store";

export type Outcome = { status: "won" | "lost" | "refunded"; payout: bigint; basis: "round" | "price" | null };

/** Win fee for calls decided by price alone, where there's no real round to read it from. */
const DEFAULT_FEE_BPS = 100;

const other = (s: SideName): SideName => (s === "up" ? "down" : "up");

function settle(c: PracticeCall, winner: SideName, winnings: bigint, feeBps: number, basis: "round" | "price"): Outcome {
  if (c.side !== winner) return { status: "lost", payout: c.stake - c.atRisk, basis };
  return { status: "won", payout: c.stake + winnings - winFee(winnings, feeBps), basis };
}

/** The result of the real round, paid as if the practice call had been in it. Null when it had no result of its own. */
export function fromRound(c: PracticeCall, r: RoundAccount): Outcome | null {
  const status = variant<StatusName>(r.status);
  if (status === "flat") return { status: "refunded", payout: c.stake, basis: "round" };
  if (status !== "upWon" && status !== "downWon") return null;
  const winner: SideName = status === "upWon" ? "up" : "down";
  const pool = { up: BigInt(r.upAtRisk.toString()), down: BigInt(r.downAtRisk.toString()) };
  return settle(c, winner, estimateWin(c.atRisk, pool[winner], pool[other(winner)]), r.winFeeBps, "round");
}

/** For rounds that never ran because too few people called: the price decides, with an equal amount on each side. */
export function fromPrices(c: PracticeCall, start: number | null, end: number | null): Outcome {
  if (start === null || end === null || start === end) return { status: "refunded", payout: c.stake, basis: start === null || end === null ? null : "price" };
  return settle(c, end > start ? "up" : "down", c.atRisk, DEFAULT_FEE_BPS, "price");
}
