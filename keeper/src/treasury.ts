// The treasury: what the vault and the boost pot hold and may give up, and the public record of every admin move,
// read from the TreasuryMoved events of the admin's transactions.
import { DatabaseSync } from "node:sqlite";
import type { PublicKey } from "@solana/web3.js";
import { pda, treasuryMoves, tokenAmount, type TreasuryMove } from "@wig/client";
import type { Chain } from "./chain";

/** Balances in lamports (the vault) and raw $WIG (the pot). `free` is what a withdrawal may take. */
export type TreasuryStatus = {
  admin: string;
  vault: { capital: bigint; openLiability: bigint; free: bigint };
  boost: { wig: bigint; promised: bigint; free: bigint; wigMint: string; wigDecimals: number; tokenProgram: string };
};

export async function treasuryStatus(chain: Chain): Promise<TreasuryStatus> {
  const [{ house, capital }, config, boostVault, boostWig] = await Promise.all([
    chain.vault(), chain.config(), chain.program.account.boostVault.fetch(pda.boostVault()), chain.connection.getAccountInfo(pda.boostWig()),
  ]);
  const liability = BigInt(house.openLiability.toString());
  const wig = boostWig ? tokenAmount(boostWig.data) : 0n;
  const promised = BigInt(boostVault.reserved.toString());
  return {
    admin: config.admin.toBase58(),
    vault: { capital, openLiability: liability, free: capital > liability ? capital - liability : 0n },
    boost: {
      wig, promised, free: wig > promised ? wig - promised : 0n,
      wigMint: config.wigMint.toBase58(), wigDecimals: config.wigDecimals, tokenProgram: (boostWig?.owner ?? config.wigMint).toBase58(),
    },
  };
}

/** A decimal amount in base units, without floating point. */
export function units(text: string, decimals: number): bigint {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!m || (m[2]?.length ?? 0) > decimals) throw new Error(`Not an amount with at most ${decimals} decimals: ${text}`);
  const raw = BigInt(m[1]) * 10n ** BigInt(decimals) + BigInt((m[2] ?? "").padEnd(decimals, "0") || "0");
  if (raw <= 0n) throw new Error("The amount must be above zero.");
  return raw;
}
export const shown = (raw: bigint, decimals: number) => {
  const s = raw.toString().padStart(decimals + 1, "0");
  return `${s.slice(0, -decimals) || "0"}.${s.slice(-decimals)}`.replace(/\.?0+$/, "");
};

export type TreasuryRow = TreasuryMove & { signature: string };

/** Every treasury move seen, kept in the keeper's database. */
export class TreasuryLog {
  private db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS treasury (signature TEXT, idx INTEGER, slot INTEGER, ts INTEGER, action TEXT, admin TEXT, counterparty TEXT,
        amount TEXT, balance TEXT, free TEXT, PRIMARY KEY (signature, idx));
      CREATE TABLE IF NOT EXISTS treasury_scanned (admin TEXT PRIMARY KEY, newest TEXT NOT NULL)`);
  }

  add(signature: string, slot: number, moves: TreasuryMove[]) {
    const put = this.db.prepare("INSERT OR IGNORE INTO treasury VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    moves.forEach((m, i) => put.run(signature, i, slot, m.ts, m.action, m.admin, m.counterparty, String(m.amount), String(m.balance), String(m.free)));
  }

  /** Newest first. */
  list(limit = 200): TreasuryRow[] {
    return (this.db.prepare("SELECT * FROM treasury ORDER BY slot DESC, idx DESC LIMIT ?").all(limit) as Record<string, string | number>[]).map((r) => ({
      signature: String(r.signature), action: r.action as TreasuryMove["action"], admin: String(r.admin), counterparty: String(r.counterparty),
      amount: BigInt(r.amount), balance: BigInt(r.balance), free: BigInt(r.free), ts: Number(r.ts),
    }));
  }

  newest(admin: string): string | undefined {
    return (this.db.prepare("SELECT newest FROM treasury_scanned WHERE admin = ?").get(admin) as { newest: string } | undefined)?.newest;
  }
  setNewest(admin: string, signature: string) {
    this.db.prepare("INSERT OR REPLACE INTO treasury_scanned VALUES (?, ?)").run(admin, signature);
  }

  /**
   * Reads the admin's transactions since the last scan and keeps the treasury moves in them. Every move needs the
   * admin's signature, so its transactions are where they all are. The first scan reads the admin's whole history.
   */
  async sync(chain: Chain, admin: PublicKey): Promise<number> {
    const key = admin.toBase58();
    const until = this.newest(key);
    const sigs: { signature: string; slot: number }[] = [];
    for (let before: string | undefined; ;) {
      const page = await chain.connection.getSignaturesForAddress(admin, { until, before, limit: 1000 }, "confirmed");
      sigs.push(...page.filter((s) => !s.err));
      if (page.length < 1000) break;
      before = page.at(-1)!.signature;
    }
    let found = 0;
    // Oldest first, so a scan stopped partway resumes after the last transaction it finished.
    for (const s of sigs.reverse()) {
      const tx = await chain.connection.getTransaction(s.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      const moves = treasuryMoves(chain.program, tx?.meta?.logMessages ?? []);
      if (moves.length) { this.add(s.signature, s.slot, moves); found += moves.length; }
      this.setNewest(key, s.signature);
    }
    return found;
  }
}
