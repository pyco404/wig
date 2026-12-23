import { DatabaseSync } from "node:sqlite";
import { buildTable, type Dir, type Outcome, type Table, type Tier } from "./odds";

/** Tokens up to this old count as new launches. */
export const LAUNCH_HOURS = 15 * 24;

/** Token age when a call was quoted. Majors have none; "unknown" is a token whose first pool wasn't found. */
export const AGE_BUCKETS = ["1-24h", "1-15d", "15d+", "majors", "unknown"] as const;
const AGE_BUCKET = `CASE WHEN tier = 'young' OR age_hours < 24 THEN '1-24h' WHEN age_hours <= ${LAUNCH_HOURS} THEN '1-15d'
  WHEN age_hours > ${LAUNCH_HOURS} THEN '15d+' WHEN tier = 'majors' THEN 'majors' ELSE 'unknown' END`;
/** Vault P&L on a group of settled calls. `pnl` is profit over at-risk SOL, null with none. */
export type PnlRow = { name: string; calls: number; hits: number; shown: number; atRisk: number; profit: number; pnl: number | null };

/** A quote as the keeper gave it, for the next backtest. */
export type QuoteLog = {
  nonce: string; ts: number; user: string; mint: string; side: Dir; entry: number; target: number; hours: number; tier: Tier;
  z: number; sigma: number; chance: number; multiplier: number; thin: boolean; stake: string; risk: number; maxPayout: string;
  /** How old the token was, from its first pool, if known. */
  ageHours: number | null;
};
/** How a placed call ended. */
export type ResultLog = {
  call: string; nonce: string; user: string; mint: string; side: Dir; entry: number; target: number; placedTs: number; deadlineTs: number;
  chanceBps: number; multiplierBps: number; status: string; why: string; hitTs: number | null; settledTs: number;
  /** Lamports. */
  paid: string; stake: string; atRisk: string; payout: string;
};

/** Past outcomes the odds come from, the tables built from them, and every quote and result. */
export class OddsStore {
  private db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS odds_outcomes (token TEXT, dir TEXT, hours INTEGER, open INTEGER, tier TEXT NOT NULL, reach REAL NOT NULL,
        source TEXT NOT NULL, PRIMARY KEY (token, dir, hours, open));
      CREATE TABLE IF NOT EXISTS odds_tables (built INTEGER PRIMARY KEY, outcomes INTEGER NOT NULL, json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS quote_log (nonce TEXT PRIMARY KEY, ts INTEGER, user TEXT, mint TEXT, side TEXT, entry REAL, target REAL,
        hours INTEGER, tier TEXT, z REAL, sigma REAL, chance REAL, multiplier REAL, thin INTEGER, stake TEXT, risk INTEGER, max_payout TEXT);
      CREATE TABLE IF NOT EXISTS call_results (call TEXT PRIMARY KEY, nonce TEXT, user TEXT, mint TEXT, side TEXT, entry REAL, target REAL,
        placed_ts INTEGER, deadline_ts INTEGER, chance_bps INTEGER, multiplier_bps INTEGER, status TEXT, why TEXT, hit_ts INTEGER,
        settled_ts INTEGER, paid TEXT, stake TEXT, at_risk TEXT, payout TEXT);
      CREATE TABLE IF NOT EXISTS reports (built INTEGER PRIMARY KEY, markdown TEXT NOT NULL)`);
    // The tier and token age each result was quoted at, so young-token and new-launch calls can be told apart.
    const columnsOf = (table: string) => (this.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
    if (!columnsOf("call_results").includes("tier")) this.db.exec("ALTER TABLE call_results ADD COLUMN tier TEXT");
    if (!columnsOf("call_results").includes("age_hours")) this.db.exec("ALTER TABLE call_results ADD COLUMN age_hours REAL");
    if (!columnsOf("quote_log").includes("age_hours")) this.db.exec("ALTER TABLE quote_log ADD COLUMN age_hours REAL");
    // Young-token quotes and results on their own, for the next backtest.
    this.db.exec(`CREATE VIEW IF NOT EXISTS young_quotes AS SELECT * FROM quote_log WHERE tier = 'young';
      CREATE VIEW IF NOT EXISTS young_results AS SELECT * FROM call_results WHERE tier = 'young';
      CREATE VIEW IF NOT EXISTS young_outcomes AS SELECT * FROM odds_outcomes WHERE tier = 'young'`);
    // New launches by age: 1–24h (priced as young) and 1–15d (priced by market cap), for the young-token report.
    const bucket = `CASE WHEN tier = 'young' OR age_hours < 24 THEN '1-24h' ELSE '1-15d' END AS age_bucket`;
    const launch = `tier = 'young' OR age_hours <= ${LAUNCH_HOURS}`;
    this.db.exec(`CREATE VIEW IF NOT EXISTS launch_quotes AS SELECT *, ${bucket} FROM quote_log WHERE ${launch};
      CREATE VIEW IF NOT EXISTS launch_results AS SELECT *, ${bucket} FROM call_results WHERE ${launch}`);
  }

  /** Adds outcomes. An outcome already there is kept: the keeper's own measure of an hour replaces nothing. */
  addOutcomes(rows: (Outcome & { open: number })[], source: "backfill" | "keeper") {
    const put = this.db.prepare("INSERT OR IGNORE INTO odds_outcomes VALUES (?, ?, ?, ?, ?, ?, ?)");
    this.db.exec("BEGIN");
    for (const r of rows) put.run(r.token, r.dir, r.hours, r.open, r.tier, r.reach, source);
    this.db.exec("COMMIT");
  }

  /** Outcomes of calls opened since `since`. */
  outcomes(since: number): Outcome[] {
    return this.db.prepare("SELECT token, dir, hours, tier, reach FROM odds_outcomes WHERE open >= ?").all(since) as Outcome[];
  }

  /** Builds and keeps a new table from the outcomes of calls opened since `since`. */
  rebuild(since: number, now: number): Table {
    const rows = this.outcomes(since);
    const table = buildTable(rows, now);
    this.db.prepare("INSERT OR REPLACE INTO odds_tables VALUES (?, ?, ?)").run(now, rows.length, JSON.stringify(table));
    return table;
  }

  /** The newest table, or null before the first is built. */
  table(): Table | null {
    const row = this.db.prepare("SELECT json FROM odds_tables ORDER BY built DESC LIMIT 1").get() as { json: string } | undefined;
    return row ? (JSON.parse(row.json) as Table) : null;
  }

  logQuote(q: QuoteLog) {
    this.db.prepare(`INSERT OR REPLACE INTO quote_log (nonce, ts, user, mint, side, entry, target, hours, tier, z, sigma, chance, multiplier,
      thin, stake, risk, max_payout, age_hours) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      q.nonce, q.ts, q.user, q.mint, q.side, q.entry, q.target, q.hours, q.tier, q.z, q.sigma, q.chance, q.multiplier, q.thin ? 1 : 0, q.stake, q.risk, q.maxPayout,
      q.ageHours,
    );
  }

  logResult(r: ResultLog) {
    this.db.prepare(`INSERT OR REPLACE INTO call_results (call, nonce, user, mint, side, entry, target, placed_ts, deadline_ts, chance_bps,
      multiplier_bps, status, why, hit_ts, settled_ts, paid, stake, at_risk, payout, tier, age_hours)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT tier FROM quote_log WHERE nonce = ?), (SELECT age_hours FROM quote_log WHERE nonce = ?))`).run(
      r.call, r.nonce, r.user, r.mint, r.side, r.entry, r.target, r.placedTs, r.deadlineTs, r.chanceBps, r.multiplierBps, r.status, r.why, r.hitTs,
      r.settledTs, r.paid, r.stake, r.atRisk, r.payout, r.nonce, r.nonce,
    );
  }

  /** A wallet's settled calls, newest first. */
  results(user: string, limit = 100): ResultLog[] {
    const rows = this.db.prepare("SELECT * FROM call_results WHERE user = ? ORDER BY settled_ts DESC LIMIT ?").all(user, limit) as Record<string, string | number | null>[];
    return rows.map((r) => ({
      call: r.call, nonce: r.nonce, user: r.user, mint: r.mint, side: r.side, entry: r.entry, target: r.target, placedTs: r.placed_ts,
      deadlineTs: r.deadline_ts, chanceBps: r.chance_bps, multiplierBps: r.multiplier_bps, status: r.status, why: r.why, hitTs: r.hit_ts,
      settledTs: r.settled_ts, paid: r.paid, stake: r.stake, atRisk: r.at_risk, payout: r.payout,
    }) as ResultLog);
  }

  /**
   * Profit and hit rate by wallet over calls settled since `since`, best first. Profit is what came back less what
   * was staked; refunds and voids count for neither.
   */
  leaderboard(since: number, limit = 100): { user: string; calls: number; hits: number; profit: number; staked: number }[] {
    return this.db.prepare(`SELECT user, count(*) AS calls, sum(status = 'hit') AS hits,
        sum(CAST(paid AS INTEGER) - CAST(stake AS INTEGER)) / 1e9 AS profit, sum(CAST(stake AS INTEGER)) / 1e9 AS staked
      FROM call_results WHERE status IN ('hit', 'miss') AND settled_ts >= ? GROUP BY user ORDER BY profit DESC LIMIT ?`)
      .all(since, limit) as { user: string; calls: number; hits: number; profit: number; staked: number }[];
  }

  /** Calls settled since `since`, by deadline, with young tokens apart: how many, SOL staked and paid, and shown chance against hits. */
  analytics(since: number) {
    return this.db.prepare(`SELECT coalesce(tier = 'young', 0) AS young, (deadline_ts - placed_ts) / 3600 AS hours, count(*) AS calls,
        sum(status = 'hit') AS hits, sum(status IN ('refunded', 'void')) AS refunded, sum(CAST(stake AS INTEGER)) / 1e9 AS staked,
        sum(CAST(paid AS INTEGER)) / 1e9 AS paid, avg(CASE WHEN status IN ('hit', 'miss') THEN chance_bps END) / 1e4 AS shown
      FROM call_results WHERE settled_ts >= ? GROUP BY young, hours ORDER BY young, hours`).all(since);
  }

  /**
   * The vault's P&L on calls settled since `since`, by direction and by token age: at-risk SOL kept from misses, less
   * what hits won on top of their own, over all the at-risk SOL taken on. Refunds and voids count for neither.
   */
  pnl(since: number): { bySide: PnlRow[]; byAge: PnlRow[] } {
    const of = (group: string) => (this.db.prepare(`SELECT ${group} AS name, count(*) AS calls, sum(status = 'hit') AS hits,
        avg(chance_bps) / 1e4 AS shown, sum(CAST(at_risk AS INTEGER)) / 1e9 AS atRisk,
        sum(CASE WHEN status = 'hit' THEN CAST(at_risk AS INTEGER) - CAST(paid AS INTEGER) ELSE CAST(at_risk AS INTEGER) END) / 1e9 AS profit
      FROM call_results WHERE status IN ('hit', 'miss') AND settled_ts >= ? GROUP BY name`).all(since) as Omit<PnlRow, "pnl">[])
      .map((r) => ({ ...r, pnl: r.atRisk > 0 ? r.profit / r.atRisk : null }));
    const order = (rows: PnlRow[], names: string[]) => names.map((name) => rows.find((r) => r.name === name)).filter((r) => r !== undefined);
    return { bySide: order(of("side"), ["up", "down"]), byAge: order(of(AGE_BUCKET), [...AGE_BUCKETS]) };
  }

  /** The newest weekly report, or null before the first. */
  report(): { built: number; markdown: string } | null {
    return (this.db.prepare("SELECT built, markdown FROM reports ORDER BY built DESC LIMIT 1").get() as { built: number; markdown: string } | undefined) ?? null;
  }
  saveReport(built: number, markdown: string) {
    this.db.prepare("INSERT OR REPLACE INTO reports VALUES (?, ?)").run(built, markdown);
  }

  /** Shown chance against what happened, for calls that hit or missed: young tokens, or all the others. */
  calibration(young = false): { calls: number; shown: number; hits: number } {
    const r = this.db.prepare(`SELECT count(*) AS calls, coalesce(avg(chance_bps) / 1e4, 0) AS shown, coalesce(sum(status = 'hit'), 0) AS hits
      FROM call_results WHERE status IN ('hit', 'miss') AND coalesce(tier = 'young', 0) = ?`).get(young ? 1 : 0) as { calls: number; shown: number; hits: number };
    return r;
  }
}
