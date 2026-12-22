// Who may call a token, and whether a caller traded it. The trading data comes from mainnet, where the tokens trade.
import { DatabaseSync } from "node:sqlite";
import { rpc } from "./mainnet";

/** Whether a wallet bought or sold a token. Swap in an indexer (Helius) for mainnet: this one scans with plain RPC. */
export interface TradeHistory {
  /**
   * Whether `user`'s balance of `mint` changed in a transaction after `since` (unix seconds): "unknown" when there was
   * too much to check.
   */
  traded(user: string, mint: string, since: number): Promise<boolean | "unknown">;
}

type Sig = { signature: string; blockTime: number | null; err: unknown };
type TokenBalance = { owner?: string; mint: string; uiTokenAmount: { amount: string } };
type Tx = { meta: { preTokenBalances?: TokenBalance[]; postTokenBalances?: TokenBalance[] } | null } | null;

/** The token balance changes for `user` in a transaction. */
export function changedMints(tx: Tx, user: string): Set<string> {
  const amounts = (list: TokenBalance[] | undefined) => {
    const m = new Map<string, bigint>();
    for (const b of list ?? []) if (b.owner === user) m.set(b.mint, (m.get(b.mint) ?? 0n) + BigInt(b.uiTokenAmount.amount));
    return m;
  };
  const [pre, post] = [amounts(tx?.meta?.preTokenBalances), amounts(tx?.meta?.postTokenBalances)];
  return new Set([...new Set([...pre.keys(), ...post.keys()])].filter((m) => (pre.get(m) ?? 0n) !== (post.get(m) ?? 0n)));
}

/**
 * Scans a wallet's recent transactions with plain RPC. Each transaction is read once and remembered. Past
 * `maxTransactions` since `since`, the answer is "unknown".
 */
export class RpcTradeHistory implements TradeHistory {
  private seen = new Map<string, Set<string>>();
  constructor(private maxTransactions = 200) {}

  async traded(user: string, mint: string, since: number): Promise<boolean | "unknown"> {
    const recent: Sig[] = [];
    for (let before: string | undefined; recent.length <= this.maxTransactions; ) {
      const page = await rpc<Sig[]>("getSignaturesForAddress", [user, { limit: 100, ...(before && { before }) }]);
      const inWindow = page.filter((s) => (s.blockTime ?? Infinity) >= since);
      recent.push(...inWindow.filter((s) => !s.err));
      if (page.length < 100 || inWindow.length < page.length) break;
      before = page.at(-1)!.signature;
    }
    if (recent.length > this.maxTransactions) return "unknown";
    for (const s of recent) {
      if (!this.seen.has(s.signature)) {
        const tx = await rpc<Tx>("getTransaction", [s.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 }]);
        if (this.seen.size > 50_000) this.seen.clear();
        this.seen.set(s.signature, changedMints(tx, user));
      }
      if (this.seen.get(s.signature)!.has(mint)) return true;
    }
    return false;
  }
}

/** Who holds a token and who made it. */
export interface Holders {
  /** The wallet that created the token, if known. */
  creator(mint: string): Promise<string | null>;
  /** Owners of the 10 largest token accounts. */
  top(mint: string): Promise<string[]>;
  /** The wallet's share of all of the token, 0 to 1. */
  share(user: string, mint: string): Promise<number>;
}

type Parsed<T> = { value: T };
type ParsedAccount = { data: { parsed: { info: { owner: string; tokenAmount: { amount: string } } } } } | null;

/** Mainnet RPC. Creators are remembered for good, top holders for 10 minutes. */
export class RpcHolders implements Holders {
  private db: DatabaseSync;
  private tops = new Map<string, { at: number; owners: string[] }>();
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec("CREATE TABLE IF NOT EXISTS token_creators (mint TEXT PRIMARY KEY, creator TEXT)");
  }

  /** The fee payer of the token's first transaction, if its history is short enough to reach it. */
  async creator(mint: string): Promise<string | null> {
    const row = this.db.prepare("SELECT creator FROM token_creators WHERE mint = ?").get(mint) as { creator: string | null } | undefined;
    if (row) return row.creator;
    let before: string | undefined;
    let first: string | undefined;
    for (let page = 0; page < 4; page++) {
      const rows = await rpc<Sig[]>("getSignaturesForAddress", [mint, { limit: 1000, ...(before && { before }) }]);
      first = rows.at(-1)?.signature ?? first;
      before = rows.at(-1)?.signature;
      if (rows.length < 1000) break;
      if (page === 3) first = undefined;
    }
    let creator: string | null = null;
    if (first) {
      const tx = await rpc<{ transaction: { message: { accountKeys: { pubkey: string; signer: boolean }[] } } } | null>("getTransaction", [
        first, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 },
      ]);
      creator = tx?.transaction.message.accountKeys.find((k) => k.signer)?.pubkey ?? null;
    }
    this.db.prepare("INSERT OR REPLACE INTO token_creators VALUES (?, ?)").run(mint, creator);
    return creator;
  }

  async top(mint: string): Promise<string[]> {
    const hit = this.tops.get(mint);
    if (hit && Date.now() - hit.at < 600_000) return hit.owners;
    const { value } = await rpc<Parsed<{ address: string }[]>>("getTokenLargestAccounts", [mint]);
    const { value: infos } = await rpc<Parsed<ParsedAccount[]>>("getMultipleAccounts", [value.slice(0, 10).map((v) => v.address), { encoding: "jsonParsed" }]);
    const owners = infos.flatMap((a) => (a?.data.parsed ? [a.data.parsed.info.owner] : []));
    this.tops.set(mint, { at: Date.now(), owners });
    return owners;
  }

  async share(user: string, mint: string): Promise<number> {
    const [{ value: accounts }, { value: supply }] = await Promise.all([
      rpc<Parsed<{ account: NonNullable<ParsedAccount> }[]>>("getTokenAccountsByOwner", [user, { mint }, { encoding: "jsonParsed" }]),
      rpc<Parsed<{ amount: string }>>("getTokenSupply", [mint]),
    ]);
    const held = accounts.reduce((sum, a) => sum + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n);
    return Number(supply.amount) > 0 ? Number(held) / Number(supply.amount) : 0;
  }
}

export type ScreenRules = { maxShare: number; tradeWindow: number };
export const SCREEN_RULES: ScreenRules = { maxShare: 0.005, tradeWindow: 86_400 };

/**
 * Why a wallet may not call a token, or null if it may: its creator, its top 10 holders, anyone holding more than
 * 0.5% of it, and anyone who traded it in the last 24 hours are kept out. Majors skip the holder checks, as nobody
 * can move their price alone.
 */
export async function screen(user: string, mint: string, major: boolean, holders: Holders, trades: TradeHistory, now: number, rules = SCREEN_RULES): Promise<string | null> {
  if (!major) {
    const [creator, top, share] = await Promise.all([holders.creator(mint), holders.top(mint), holders.share(user, mint)]);
    if (creator === user) return "You created this token, so you can't call it.";
    if (top.includes(user)) return "You're one of this token's 10 largest holders, so you can't call it.";
    if (share > rules.maxShare) return `You hold ${(share * 100).toFixed(2)}% of this token. Calls are for wallets holding ${rules.maxShare * 100}% or less.`;
  }
  const traded = await trades.traded(user, mint, now - rules.tradeWindow);
  if (traded === "unknown") return "This wallet made too many transactions in the last 24 hours for us to check it. Try another wallet.";
  if (traded) return "You traded this token in the last 24 hours, so you can't call it yet.";
  return null;
}

/**
 * Wallets that were first funded by the same wallet. Only flagged for review, never blocked: a shared funder is
 * often an exchange. Groups bigger than `maxGroup` are left out, as those are faucets and exchanges.
 */
export class FundingFlags {
  private db: DatabaseSync;
  constructor(path: string, private firstFunder: (user: string) => Promise<string | null>, private maxGroup = 20) {
    this.db = new DatabaseSync(path);
    this.db.exec("CREATE TABLE IF NOT EXISTS wallet_funders (user TEXT PRIMARY KEY, funder TEXT)");
  }
  async note(user: string) {
    if (this.db.prepare("SELECT 1 FROM wallet_funders WHERE user = ?").get(user)) return;
    this.db.prepare("INSERT OR REPLACE INTO wallet_funders VALUES (?, ?)").run(user, await this.firstFunder(user));
  }
  /** Funders shared by more than one caller, with their wallets. */
  groups(): { funder: string; wallets: string[] }[] {
    const rows = this.db.prepare(`SELECT funder, group_concat(user) AS wallets, count(*) AS n FROM wallet_funders
      WHERE funder IS NOT NULL GROUP BY funder HAVING n > 1 AND n <= ?`).all(this.maxGroup) as { funder: string; wallets: string }[];
    return rows.map((r) => ({ funder: r.funder, wallets: r.wallets.split(",") }));
  }
}
