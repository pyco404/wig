import { lossOf, moveFactor, PRICE_SCALE, type RoundAccount, variant, winFee, winOf, type SideName, type StatusName } from "@wig/client";
import type { PracticeCall } from "./store";

export type Outcome = { status: "won" | "lost" | "refunded"; payout: bigint; basis: "round" | "price" | null };

/** Win fee for calls decided by price alone, where there's no real round to read it from. */
const DEFAULT_FEE_BPS = 100;

const other = (s: SideName): SideName => (s === "up" ? "down" : "up");

function settle(c: PracticeCall, winner: SideName, winnings: bigint, factor: bigint, feeBps: number, basis: "round" | "price"): Outcome {
  if (c.side !== winner) return { status: "lost", payout: c.stake - lossOf(c.atRisk, factor), basis };
  return { status: "won", payout: c.stake + winnings - winFee(winnings, feeBps), basis };
}

/** The result of the real round, paid as if the practice call had been in it. Null when it had no result of its own. */
export function fromRound(c: PracticeCall, r: RoundAccount): Outcome | null {
  const status = variant<StatusName>(r.status);
  if (status === "flat") return { status: "refunded", payout: c.stake, basis: "round" };
  if (status !== "upWon" && status !== "downWon") return null;
  const winner: SideName = status === "upWon" ? "up" : "down";
  const pool = { up: BigInt(r.upAtRisk.toString()), down: BigInt(r.downAtRisk.toString()) };
  const factor = moveFactor(BigInt(r.startPrice.toString()), BigInt(r.endPrice.toString()), r.maxMoveBps);
  return settle(c, winner, winOf(c.atRisk, pool[winner] + c.atRisk, pool[other(winner)], factor), factor, r.winFeeBps, "round");
}

/** For rounds that never ran because too few people called: the price decides, with an equal amount on each side. */
export function fromPrices(c: PracticeCall, start: number | null, end: number | null): Outcome {
  if (start === null || end === null || start === end) return { status: "refunded", payout: c.stake, basis: start === null || end === null ? null : "price" };
  const [from, to] = [start, end].map((p) => BigInt(Math.round(p * PRICE_SCALE)));
  const factor = moveFactor(from, to, c.maxMoveBps);
  return settle(c, end > start ? "up" : "down", winOf(c.atRisk, c.atRisk, c.atRisk, factor), factor, DEFAULT_FEE_BPS, "price");
}
