import { refundDelay, type RoundAccount, variant, type StatusName } from "@wig/client";

export type RoundAction = "none" | "cancel" | "lock" | "settle" | "close";

/** What a round needs right now. Mirrors the program's own rules. */
export function nextAction(r: RoundAccount, now: number, retention: number): RoundAction {
  const status = variant<StatusName>(r.status);
  const delay = refundDelay(r.duration.toNumber());
  const [lock, end] = [r.lockTs.toNumber(), r.endTs.toNumber()];
  // From before winnings depended on how far the price goes. These can only be refunded.
  if (r.maxMoveBps === 0 && (status === "open" || status === "locked")) return "cancel";
  if (status === "open") {
    if (now < lock) return "none";
    if (r.upAtRisk.isZero() || r.downAtRisk.isZero() || now >= lock + delay) return "cancel";
    return now < end ? "lock" : "none";
  }
  if (status === "locked") {
    if (now < end) return "none";
    return now >= end + delay ? "cancel" : "settle";
  }
  if (!r.owed.isZero()) return "none";
  const empty = r.upCount + r.downCount === 0;
  return empty || now >= r.settledTs.toNumber() + retention ? "close" : "none";
}

/** True while a round's start or end TWAP window is running, so its token needs samples. */
export function needsSamples(r: RoundAccount, now: number, window: number, margin: number): boolean {
  const status = variant<StatusName>(r.status);
  const due = status === "open" ? r.lockTs.toNumber() : status === "locked" ? r.endTs.toNumber() : null;
  return due !== null && now >= due - window - margin && now <= due + margin;
}
