import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { SideName } from "@wig/client";

/** Every account starts with this much virtual SOL. */
export const PRACTICE_LAMPORTS = 1_000_000_000n;

export type PracticeCall = {
  id: number; wallet: string; round: string; mint: string; duration: number; roundId: number;
  side: SideName; stake: bigint; atRisk: bigint; risk: number; maxMoveBps: number; lockTs: number; endTs: number; placedTs: number;
  status: "open" | "won" | "lost" | "refunded"; payout: bigint;
  /** "round": the real round's own result. "price": the real round had too few callers, so the price decided. */
  basis: "round" | "price" | null;
};
export type NewCall = Omit<PracticeCall, "id" | "status" | "payout" | "basis">;
type Row = Record<string, string | number | null>;

const toCall = (r: Row): PracticeCall => ({
  id: r.id as number, wallet: r.wallet as string, round: r.round as string, mint: r.mint as string, duration: r.duration as number,
  roundId: r.round_id as number, side: r.side as SideName, stake: BigInt(r.stake!), atRisk: BigInt(r.at_risk!), risk: r.risk as number,
  maxMoveBps: r.max_move_bps as number, lockTs: r.lock_ts as number, endTs: r.end_ts as number, placedTs: r.placed_ts as number,
  status: r.status as PracticeCall["status"], payout: BigInt(r.payout!), basis: r.basis as PracticeCall["basis"],
});

/** Everything about people that isn't on-chain. Amounts are lamports, stored as text. */
export class AccountStore {
  private db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS users (wallet TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, referrer TEXT, created_ts INTEGER NOT NULL, practice TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS practice (
        id INTEGER PRIMARY KEY, wallet TEXT NOT NULL, round TEXT NOT NULL, mint TEXT NOT NULL, duration INTEGER NOT NULL, round_id INTEGER NOT NULL,
        side TEXT NOT NULL, stake TEXT NOT NULL, at_risk TEXT NOT NULL, risk INTEGER NOT NULL, max_move_bps INTEGER NOT NULL, lock_ts INTEGER NOT NULL, end_ts INTEGER NOT NULL,
        placed_ts INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'open', payout TEXT NOT NULL DEFAULT '0', basis TEXT, UNIQUE (wallet, round));
      CREATE TABLE IF NOT EXISTS push (endpoint TEXT PRIMARY KEY, wallet TEXT NOT NULL, subscription TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS emails (wallet TEXT PRIMARY KEY, email TEXT NOT NULL, token TEXT NOT NULL UNIQUE, confirmed INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS email_sends (wallet TEXT NOT NULL, ts INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS notified (round TEXT PRIMARY KEY, ts INTEGER NOT NULL)`);
  }
  private all = (sql: string, ...args: (string | number | null)[]) => this.db.prepare(sql).all(...args) as Row[];
  private one = (sql: string, ...args: (string | number | null)[]) => this.db.prepare(sql).get(...args) as Row | undefined;
  private run = (sql: string, ...args: (string | number | null)[]) => Number(this.db.prepare(sql).run(...args).changes);
  private atomic<T>(job: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const v = job();
      this.db.exec("COMMIT");
      return v;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  /** A value made once and kept, such as the key that signs sessions. */
  setting(name: string, make: () => string): string {
    this.run("INSERT OR IGNORE INTO settings VALUES (?, ?)", name, make());
    return this.one("SELECT value FROM settings WHERE name = ?", name)!.value as string;
  }

  /** Creates the account on first sign-in. A referral only counts then, and never for your own code. */
  user(wallet: string, now: number, ref?: string | null) {
    const referrer = ref ? (this.one("SELECT wallet FROM users WHERE code = ?", ref)?.wallet as string | undefined) ?? null : null;
    this.run("INSERT OR IGNORE INTO users VALUES (?, ?, ?, ?, ?)", wallet, randomBytes(5).toString("hex"), referrer, now, PRACTICE_LAMPORTS.toString());
    const u = this.one("SELECT * FROM users WHERE wallet = ?", wallet)!;
    return { wallet, code: u.code as string, referrer: u.referrer as string | null, practice: BigInt(u.practice!) };
  }
  referrals = (wallet: string) => this.one("SELECT count(*) AS n FROM users WHERE referrer = ?", wallet)!.n as number;

  practiceCalls = (wallet: string) => this.all("SELECT * FROM practice WHERE wallet = ? ORDER BY id DESC LIMIT 50", wallet).map(toCall);
  openPractice = () => this.all("SELECT * FROM practice WHERE status = 'open'").map(toCall);

  /** Takes the stake from the virtual balance. Returns why not, or null. */
  placePractice(c: NewCall): string | null {
    return this.atomic(() => {
      const balance = BigInt(this.one("SELECT practice FROM users WHERE wallet = ?", c.wallet)!.practice!);
      if (c.stake > balance) return "That's more than your practice balance.";
      if (this.one("SELECT 1 AS x FROM practice WHERE wallet = ? AND round = ?", c.wallet, c.round)) return "You already have a practice call in this round.";
      this.run("UPDATE users SET practice = ? WHERE wallet = ?", (balance - c.stake).toString(), c.wallet);
      this.run(`INSERT INTO practice (wallet, round, mint, duration, round_id, side, stake, at_risk, risk, max_move_bps, lock_ts, end_ts, placed_ts)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, c.wallet, c.round, c.mint, c.duration, c.roundId, c.side, c.stake.toString(), c.atRisk.toString(), c.risk, c.maxMoveBps, c.lockTs, c.endTs, c.placedTs);
      return null;
    });
  }
  /** Ends a practice call and credits its payout. False if it had already ended. */
  finishPractice(id: number, status: "won" | "lost" | "refunded", payout: bigint, basis: "round" | "price" | null): boolean {
    return this.atomic(() => {
      if (!this.run("UPDATE practice SET status = ?, payout = ?, basis = ? WHERE id = ? AND status = 'open'", status, payout.toString(), basis, id)) return false;
      const { wallet } = this.one("SELECT wallet FROM practice WHERE id = ?", id)!;
      const balance = BigInt(this.one("SELECT practice FROM users WHERE wallet = ?", wallet)!.practice!);
      this.run("UPDATE users SET practice = ? WHERE wallet = ?", (balance + payout).toString(), wallet);
      return true;
    });
  }

  addPush(wallet: string, endpoint: string, subscription: string) {
    this.run("INSERT OR REPLACE INTO push VALUES (?, ?, ?)", endpoint, wallet, subscription);
    // Old browsers and devices pile up otherwise.
    this.run("DELETE FROM push WHERE wallet = ? AND rowid NOT IN (SELECT rowid FROM push WHERE wallet = ? ORDER BY rowid DESC LIMIT 10)", wallet, wallet);
  }
  dropPush = (endpoint: string, wallet?: string) =>
    wallet ? this.run("DELETE FROM push WHERE endpoint = ? AND wallet = ?", endpoint, wallet) : this.run("DELETE FROM push WHERE endpoint = ?", endpoint);
  pushFor = (wallet: string) => this.all("SELECT endpoint, subscription FROM push WHERE wallet = ?", wallet) as { endpoint: string; subscription: string }[];

  email(wallet: string) {
    const r = this.one("SELECT * FROM emails WHERE wallet = ?", wallet);
    return r ? { address: r.email as string, token: r.token as string, confirmed: r.confirmed === 1 } : null;
  }
  /** Saves an unconfirmed address and returns its token, or null when this wallet has asked too often. */
  setEmail(wallet: string, email: string, now: number): string | null {
    this.run("DELETE FROM email_sends WHERE ts < ?", now - 86400);
    const { n, last } = this.one("SELECT count(*) AS n, max(ts) AS last FROM email_sends WHERE wallet = ?", wallet)!;
    if ((n as number) >= 5 || (last !== null && now - (last as number) < 60)) return null;
    const token = randomBytes(24).toString("base64url");
    this.run("INSERT INTO email_sends VALUES (?, ?)", wallet, now);
    this.run("INSERT OR REPLACE INTO emails VALUES (?, ?, ?, 0)", wallet, email, token);
    return token;
  }
  confirmEmail = (token: string) => this.run("UPDATE emails SET confirmed = 1 WHERE token = ?", token) > 0;
  stopEmail = (token: string) => this.run("DELETE FROM emails WHERE token = ?", token) > 0;
  dropEmail = (wallet: string) => this.run("DELETE FROM emails WHERE wallet = ?", wallet);

  /** True the first time it's asked about a round. */
  firstNotice = (round: string, now: number) => this.run("INSERT OR IGNORE INTO notified VALUES (?, ?)", round, now) > 0;
  /** Wallets that want to hear about their rounds. */
  listening = () => new Set(this.all("SELECT wallet FROM push UNION SELECT wallet FROM emails WHERE confirmed = 1").map((r) => r.wallet as string));
}
