import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { SideName } from "@wig/client";

/** Every account starts with this much virtual SOL. */
export const PRACTICE_LAMPORTS = 1_000_000_000n;

export type PracticeCall = {
  id: number; wallet: string; mint: string; side: SideName; entry: number; target: number; placedTs: number; deadlineTs: number;
  stake: bigint; atRisk: bigint; risk: number; multiplierBps: number; chanceBps: number;
  status: "open" | "hit" | "miss" | "refunded"; payout: bigint; hitTs: number | null;
};
export type NewCall = Omit<PracticeCall, "id" | "status" | "payout" | "hitTs">;
type Row = Record<string, string | number | null>;

const toCall = (r: Row): PracticeCall => ({
  id: r.id as number, wallet: r.wallet as string, mint: r.mint as string, side: r.side as SideName, entry: r.entry as number, target: r.target as number,
  placedTs: r.placed_ts as number, deadlineTs: r.deadline_ts as number, stake: BigInt(r.stake!), atRisk: BigInt(r.at_risk!), risk: r.risk as number,
  multiplierBps: r.multiplier_bps as number, chanceBps: r.chance_bps as number, status: r.status as PracticeCall["status"], payout: BigInt(r.payout!),
  hitTs: r.hit_ts as number | null,
});

/** At most this many open practice calls per wallet. */
const MAX_OPEN = 10;

/** Everything about people that isn't on-chain. Amounts are lamports, stored as text. */
export class AccountStore {
  private db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS users (wallet TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, referrer TEXT, created_ts INTEGER NOT NULL, practice TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS practice_calls (
        id INTEGER PRIMARY KEY, wallet TEXT NOT NULL, mint TEXT NOT NULL, side TEXT NOT NULL, entry REAL NOT NULL, target REAL NOT NULL,
        placed_ts INTEGER NOT NULL, deadline_ts INTEGER NOT NULL, stake TEXT NOT NULL, at_risk TEXT NOT NULL, risk INTEGER NOT NULL,
        multiplier_bps INTEGER NOT NULL, chance_bps INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'open', payout TEXT NOT NULL DEFAULT '0', hit_ts INTEGER);
      CREATE TABLE IF NOT EXISTS push (endpoint TEXT PRIMARY KEY, wallet TEXT NOT NULL, subscription TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS emails (wallet TEXT PRIMARY KEY, email TEXT NOT NULL, token TEXT NOT NULL UNIQUE, confirmed INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS email_sends (wallet TEXT NOT NULL, ts INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS notified_calls (call TEXT PRIMARY KEY, ts INTEGER NOT NULL)`);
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

  practiceCalls = (wallet: string) => this.all("SELECT * FROM practice_calls WHERE wallet = ? ORDER BY id DESC LIMIT 50", wallet).map(toCall);
  openPractice = () => this.all("SELECT * FROM practice_calls WHERE status = 'open'").map(toCall);

  /** Takes the stake from the virtual balance. Returns why not, or null. */
  placePractice(c: NewCall): string | null {
    return this.atomic(() => {
      const balance = BigInt(this.one("SELECT practice FROM users WHERE wallet = ?", c.wallet)!.practice!);
      if (c.stake > balance) return "That's more than your practice balance.";
      if ((this.one("SELECT count(*) AS n FROM practice_calls WHERE wallet = ? AND status = 'open'", c.wallet)!.n as number) >= MAX_OPEN)
        return `You can have ${MAX_OPEN} practice calls open at a time.`;
      this.run("UPDATE users SET practice = ? WHERE wallet = ?", (balance - c.stake).toString(), c.wallet);
      this.run(`INSERT INTO practice_calls (wallet, mint, side, entry, target, placed_ts, deadline_ts, stake, at_risk, risk, multiplier_bps, chance_bps)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, c.wallet, c.mint, c.side, c.entry, c.target, c.placedTs, c.deadlineTs, c.stake.toString(),
        c.atRisk.toString(), c.risk, c.multiplierBps, c.chanceBps);
      return null;
    });
  }
  /** Ends a practice call and credits its payout. False if it had already ended. */
  finishPractice(id: number, status: "hit" | "miss" | "refunded", payout: bigint, hitTs: number | null): boolean {
    return this.atomic(() => {
      if (!this.run("UPDATE practice_calls SET status = ?, payout = ?, hit_ts = ? WHERE id = ? AND status = 'open'", status, payout.toString(), hitTs, id)) return false;
      const { wallet } = this.one("SELECT wallet FROM practice_calls WHERE id = ?", id)!;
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

  /** True the first time it's asked about a call. */
  firstNotice = (call: string, now: number) => this.run("INSERT OR IGNORE INTO notified_calls VALUES (?, ?)", call, now) > 0;
  /** Wallets that want to hear how their calls ended. */
  listening = () => new Set(this.all("SELECT wallet FROM push UNION SELECT wallet FROM emails WHERE confirmed = 1").map((r) => r.wallet as string));
}
