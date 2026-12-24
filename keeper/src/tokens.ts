import { DatabaseSync } from "node:sqlite";
import type { Category } from "./listing";
import { bySlug, type Launchpad, type Verdict } from "./launchpads";

export type TokenRow = {
  mint: string; category: Category;
  /** Null for majors, which nobody launched. */
  launchpad: string | null; via: Verdict["via"];
  quoteMint: string | null; quoteSymbol: string | null;
  /** The bonding curve, while the token still trades on it. */
  curve: string | null;
  liquidityUsd: number | null; listed: boolean;
  /** When its first pool was made, in seconds, if known. */
  created?: number | null;
};
export type PublicToken = {
  mint: string; category: Category; launchpad: Launchpad | null; quote_asset: { mint: string; symbol: string } | null; liquidity_usd: number | null; listed: boolean;
};

/** Where each token was launched and what it is paired with. */
export class TokenStore {
  private db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS tokens (
      mint TEXT PRIMARY KEY, category TEXT NOT NULL, launchpad TEXT, via TEXT NOT NULL, quote_mint TEXT, quote_asset TEXT,
      curve TEXT, liquidity_usd REAL, listed INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS calls (mint TEXT PRIMARY KEY, last_ts INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS auto_tracked (mint TEXT PRIMARY KEY, rank INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS flagged (mint TEXT PRIMARY KEY, symbol TEXT NOT NULL, reason TEXT NOT NULL,
        mcap_usd REAL, liquidity_usd REAL, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL)`);
    const columns = (this.db.prepare("PRAGMA table_info(tokens)").all() as { name: string }[]).map((c) => c.name);
    if (!columns.includes("created")) this.db.exec("ALTER TABLE tokens ADD COLUMN created INTEGER");
  }
  put(t: TokenRow) {
    this.db.prepare("INSERT OR REPLACE INTO tokens VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(t.mint, t.category, t.launchpad, t.via, t.quoteMint, t.quoteSymbol, t.curve, t.liquidityUsd, t.listed ? 1 : 0, t.created ?? null);
  }
  all(): Map<string, TokenRow> {
    const rows = this.db.prepare("SELECT * FROM tokens").all() as Record<string, string | number | null>[];
    return new Map(rows.map((r) => [r.mint as string, {
      mint: r.mint, category: r.category, launchpad: r.launchpad, via: r.via, quoteMint: r.quote_mint, quoteSymbol: r.quote_asset,
      curve: r.curve, liquidityUsd: r.liquidity_usd, listed: r.listed === 1, created: r.created,
    } as TokenRow]));
  }
  /** How old a token is, in hours, from its first pool. Null if that isn't known. */
  ageHours(mint: string, now: number): number | null {
    const row = this.db.prepare("SELECT created FROM tokens WHERE mint = ?").get(mint) as { created: number | null } | undefined;
    return row?.created ? (now - row.created) / 3600 : null;
  }
  /** Notes a call at `ts`, unless a later one is known. */
  called(mint: string, ts: number) {
    this.db.prepare("INSERT INTO calls VALUES (?, ?) ON CONFLICT (mint) DO UPDATE SET last_ts = max(last_ts, excluded.last_ts)").run(mint, ts);
  }
  /** When each token was last called. */
  calls(): Map<string, number> {
    return new Map((this.db.prepare("SELECT mint, last_ts FROM calls").all() as { mint: string; last_ts: number }[]).map((r) => [r.mint, r.last_ts]));
  }
  /** The automatically tracked tokens, best first. Kept so a restart doesn't have to wait for the next refresh. */
  auto(): string[] {
    return (this.db.prepare("SELECT mint FROM auto_tracked ORDER BY rank").all() as { mint: string }[]).map((r) => r.mint);
  }
  setAuto(mints: string[]) {
    this.db.exec("BEGIN; DELETE FROM auto_tracked");
    const add = this.db.prepare("INSERT OR IGNORE INTO auto_tracked VALUES (?, ?)");
    mints.forEach((m, i) => add.run(m, i));
    this.db.exec("COMMIT");
  }
  /** Listed tokens keep the category they were listed in, so one can move from new to established. */
  /** Tokens left out for a market cap that can't be trusted, kept for review. Returns the ones not seen before. */
  flag(rows: { mint: string; symbol: string; reason: string; mcapUsd: number | null; liquidityUsd: number | null }[], now: number): string[] {
    const seen = new Set((this.db.prepare("SELECT mint FROM flagged").all() as { mint: string }[]).map((r) => r.mint));
    const put = this.db.prepare(`INSERT INTO flagged VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (mint) DO UPDATE SET
      symbol = excluded.symbol, reason = excluded.reason, mcap_usd = excluded.mcap_usd, liquidity_usd = excluded.liquidity_usd, last_seen = excluded.last_seen`);
    for (const r of rows) put.run(r.mint, r.symbol, r.reason, r.mcapUsd, r.liquidityUsd, now, now);
    return rows.map((r) => r.mint).filter((m) => !seen.has(m));
  }

  /** Flagged tokens, most recently seen first. */
  flagged(): { mint: string; symbol: string; reason: string; mcap_usd: number | null; liquidity_usd: number | null; first_seen: number; last_seen: number }[] {
    return this.db.prepare("SELECT * FROM flagged ORDER BY last_seen DESC, mcap_usd DESC LIMIT 500").all() as never;
  }

  setListed(mints: string[]) {
    this.db.exec("BEGIN; UPDATE tokens SET listed = 0");
    const set = this.db.prepare("UPDATE tokens SET listed = 1 WHERE mint = ?");
    for (const m of mints) set.run(m);
    this.db.exec("COMMIT");
  }
}

export const toPublic = (t: TokenRow): PublicToken => ({
  mint: t.mint, category: t.category, launchpad: t.launchpad === null ? null : bySlug(t.launchpad),
  quote_asset: t.quoteMint ? { mint: t.quoteMint, symbol: t.quoteSymbol ?? `${t.quoteMint.slice(0, 4)}…` } : null,
  liquidity_usd: t.liquidityUsd, listed: t.listed,
});
