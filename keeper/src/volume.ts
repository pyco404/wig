import { DatabaseSync } from "node:sqlite";
import { type Category, durationLabel, EXPIRIES } from "@wig/client";
import type { RoundRow } from "./chain";

type Totals = { rounds: number; calls: number; stake_sol: number; at_risk_sol: number };
export type VolumeReport = { since: number; expiries: ({ expiry: string; duration: number; by_category: Partial<Record<Category, Totals>> } & Totals)[] };

const none = (): Totals => ({ rounds: 0, calls: 0, stake_sol: 0, at_risk_sol: 0 });

/** What was staked in each round that got calls. Kept here because rounds are closed on-chain after a while. */
export class VolumeStore {
  private db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS round_volume (
      round TEXT PRIMARY KEY, mint TEXT NOT NULL, category TEXT NOT NULL, duration INTEGER NOT NULL, open_ts INTEGER NOT NULL,
      calls INTEGER NOT NULL, stake INTEGER NOT NULL, at_risk INTEGER NOT NULL)`);
  }
  /** Totals only grow while a round is open. The category stays as it was at the first call. */
  record({ key, account: a }: Pick<RoundRow, "key" | "account">, category: Category) {
    this.db.prepare(`INSERT INTO round_volume VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (round) DO UPDATE SET calls = excluded.calls, stake = excluded.stake, at_risk = excluded.at_risk`)
      .run(key.toBase58(), a.mint.toBase58(), category, a.duration.toNumber(), a.openTs.toNumber(), a.upCount + a.downCount,
        BigInt(a.upStake.add(a.downStake).toString()), BigInt(a.upAtRisk.add(a.downAtRisk).toString()));
  }
  /** Rounds opened since `since`, shortest expiry first. Expiries on offer are listed even without calls. */
  report(since: number): VolumeReport {
    const rows = this.db.prepare(`SELECT duration, category, count(*) AS rounds, sum(calls) AS calls, sum(stake) / 1e9 AS stake_sol, sum(at_risk) / 1e9 AS at_risk_sol
      FROM round_volume WHERE open_ts >= ? GROUP BY duration, category`).all(since) as (Totals & { duration: number; category: Category })[];
    const durations = [...new Set([...Object.values(EXPIRIES).flat(), ...rows.map((r) => r.duration)])].sort((a, b) => a - b);
    return {
      since,
      expiries: durations.map((duration) => {
        const total = none();
        const by_category: Partial<Record<Category, Totals>> = {};
        for (const { duration: _, category, ...t } of rows.filter((r) => r.duration === duration)) {
          by_category[category] = t;
          for (const k of Object.keys(total) as (keyof Totals)[]) total[k] += t[k];
        }
        return { expiry: durationLabel(duration), duration, ...total, by_category };
      }),
    };
  }
}
