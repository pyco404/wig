import { DatabaseSync } from "node:sqlite";

/** Raw $WIG by wallet. A wallet that isn't listed held none. */
export type Balances = Map<string, bigint>;
export type Snapshot = { ts: number; balances: Balances };

/**
 * Each wallet's lowest balance over [now - window, now]. The newest snapshot from before the window counts too:
 * without it, $WIG bought just after the window opened would pass as held throughout.
 * `complete` is false while history is too short or has a hole. The minimums are then too generous to raise anyone's holding.
 */
export function minimums(snapshots: Snapshot[], now: number, window: number, interval: number): { complete: boolean; min: Balances } {
  const sorted = [...snapshots].sort((a, b) => a.ts - b.ts);
  const start = sorted.findLastIndex((s) => s.ts <= now - window);
  const used = sorted.slice(Math.max(0, start));
  if (!used.length) return { complete: false, min: new Map() };
  const gaps = used.map((s, i) => (used[i + 1]?.ts ?? now) - s.ts);
  const min: Balances = new Map(used[0].balances);
  for (const { balances } of used.slice(1)) {
    for (const [user, held] of min) {
      const next = balances.get(user) ?? 0n;
      if (next < held) min.set(user, next);
    }
  }
  return { complete: start >= 0 && Math.max(...gaps) <= 3 * interval, min };
}

export type HoldingChange = { user: string; amount: bigint; close: boolean };

/** What to write on-chain. `posted` maps wallets with a holding account to what it says now. */
export function changes(
  { complete, min }: { complete: boolean; min: Balances },
  posted: Map<string, { amount: bigint; used: bigint }>,
  /** Raw $WIG a wallet needs before it gets a holding account. */
  threshold: bigint,
): HoldingChange[] {
  const out: HoldingChange[] = [];
  for (const [user, was] of posted) {
    const seen = min.get(user) ?? 0n;
    const amount = !complete && seen > was.amount ? was.amount : seen;
    // A holding still reserved by calls stays, at zero, until they release it.
    if (amount === 0n && was.used === 0n) out.push({ user, amount, close: true });
    else if (amount !== was.amount) out.push({ user, amount, close: false });
  }
  if (complete) {
    for (const [user, amount] of min) {
      if (!posted.has(user) && amount > 0n && amount >= threshold) out.push({ user, amount, close: false });
    }
  }
  return out;
}

/** Snapshots survive a restart, so a deploy doesn't restart everyone's 24 hours. */
export class HoldingStore {
  private db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS snapshots (mint TEXT, ts INTEGER, PRIMARY KEY (mint, ts));
      CREATE TABLE IF NOT EXISTS balances (mint TEXT, ts INTEGER, user TEXT, amount TEXT, PRIMARY KEY (mint, ts, user));`);
  }
  latest(mint: string): number | null {
    return (this.db.prepare("SELECT max(ts) AS ts FROM snapshots WHERE mint = ?").get(mint) as { ts: number | null }).ts;
  }
  add(mint: string, { ts, balances }: Snapshot) {
    this.db.exec("BEGIN");
    try {
      const row = this.db.prepare("INSERT OR REPLACE INTO balances VALUES (?, ?, ?, ?)");
      for (const [user, amount] of balances) row.run(mint, ts, user, amount.toString());
      // Written last and in the same transaction, so a half-saved snapshot never counts.
      this.db.prepare("INSERT OR REPLACE INTO snapshots VALUES (?, ?)").run(mint, ts);
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  all(mint: string): Snapshot[] {
    const out = new Map(
      (this.db.prepare("SELECT ts FROM snapshots WHERE mint = ? ORDER BY ts").all(mint) as { ts: number }[])
        .map(({ ts }) => [ts, new Map<string, bigint>()]),
    );
    const rows = this.db.prepare("SELECT ts, user, amount FROM balances WHERE mint = ?").all(mint) as { ts: number; user: string; amount: string }[];
    for (const r of rows) out.get(r.ts)?.set(r.user, BigInt(r.amount));
    return [...out].map(([ts, balances]) => ({ ts, balances }));
  }
  prune(before: number) {
    for (const table of ["balances", "snapshots"]) this.db.prepare(`DELETE FROM ${table} WHERE ts < ?`).run(before);
  }
}
