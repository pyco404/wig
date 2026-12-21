import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  ComputeBudgetProgram, PublicKey, SYSVAR_CLOCK_PUBKEY, Transaction, type Connection, type Keypair,
  type TransactionInstruction,
} from "@solana/web3.js";
import { confirm, getProgram, instructions, pda, positionFilters, roundFilters, variant, type RoundAccount, type StatusName, tokenAmount, wigAta } from "@wig/client";

/** Token accounts start with mint (32 bytes), owner (32), amount (8). */
const OWNER_AND_AMOUNT = { offset: 32, length: 40 };

export type RoundRow = { key: PublicKey; account: RoundAccount };

/** Reads and writes for the cluster the program lives on. */
export class Chain {
  program;
  ix;
  constructor(public connection: Connection, public signer: Keypair) {
    this.program = getProgram(connection);
    this.ix = instructions(this.program);
  }

  /** The cluster's own clock, which is what the program compares against. */
  async now(): Promise<number> {
    const info = await this.connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY, "confirmed");
    return Number(Buffer.from(info!.data).readBigInt64LE(32));
  }

  async rounds(status: StatusName): Promise<RoundRow[]> {
    const rows = await this.program.account.round.all([roundFilters.status(status)]);
    return rows.map((r) => ({ key: r.publicKey, account: r.account }));
  }

  async reservingPositions() {
    return (await this.program.account.position.all([positionFilters.reserving()])).map((p) => p.account);
  }

  /** Which of these rounds are over. A closed round account counts. */
  async finished(rounds: string[]): Promise<Set<string>> {
    const out = new Set<string>();
    for (let i = 0; i < rounds.length; i += 100) {
      const keys = rounds.slice(i, i + 100);
      const accounts = await this.program.account.round.fetchMultiple(keys);
      accounts.forEach((a, j) => {
        if (!a || !["open", "locked"].includes(variant(a.status))) out.add(keys[j]);
      });
    }
    return out;
  }

  /** Holding accounts by wallet. */
  async holdings(): Promise<Map<string, { amount: bigint; used: bigint }>> {
    const rows = await this.program.account.holding.all();
    return new Map(rows.map(({ account: a }) =>
      [a.user.toBase58(), { amount: BigInt(a.amount.toString()), used: BigInt(a.capacityUsed.toString()) }]));
  }

  /**
   * $WIG by wallet, across all its token accounts. Needs an RPC that indexes token accounts. Without one,
   * `full` is false and only the largest holders, everyone who has called, and `known` wallets are covered.
   */
  async wigBalances(mint: PublicKey, known: string[]): Promise<{ balances: Map<string, bigint>; full: boolean }> {
    const balances = new Map<string, bigint>();
    const count = (owner: PublicKey, amount: bigint) => {
      // Program-owned addresses, such as liquidity pools, can't place calls.
      if (amount > 0n && PublicKey.isOnCurve(owner)) balances.set(owner.toBase58(), (balances.get(owner.toBase58()) ?? 0n) + amount);
    };
    const tokenProgram = (await this.connection.getAccountInfo(mint))!.owner;
    try {
      const rows = await this.connection.getProgramAccounts(tokenProgram, {
        dataSlice: OWNER_AND_AMOUNT,
        filters: [
          { memcmp: { offset: 0, bytes: mint.toBase58() } },
          ...(tokenProgram.equals(TOKEN_PROGRAM_ID) ? [{ dataSize: 165 }] : []),
        ],
      });
      for (const { account: { data } } of rows) count(new PublicKey(data.subarray(0, 32)), data.readBigUInt64LE(32));
      return { balances, full: true };
    } catch (e) {
      if (!/secondary index|unavailable|disabled|not (supported|available)/i.test((e as Error).message)) throw e;
    }
    const callers = (await this.program.account.position.all()).map((p) => p.account.user.toBase58());
    const largest = await this.connection.getTokenLargestAccounts(mint).then((r) => r.value.map((v) => v.address), () => []);
    const users = [...new Set([...known, ...callers])].map((u) => new PublicKey(u));
    const accounts = new Map([...largest, ...users.map((u) => wigAta(mint, u, tokenProgram))].map((k) => [k.toBase58(), k]));
    const keys = [...accounts.values()];
    for (let i = 0; i < keys.length; i += 100) {
      for (const info of await this.connection.getMultipleAccountsInfo(keys.slice(i, i + 100))) {
        if (info && info.data.length >= 72) count(new PublicKey(info.data.subarray(32, 64)), tokenAmount(info.data));
      }
    }
    return { balances, full: false };
  }

  config = () => this.program.account.config.fetch(pda.config());
  boostVault = () => this.program.account.boostVault.fetch(pda.boostVault());
  epochs = (ids: number[]) => this.program.account.boostEpoch.fetchMultiple(ids.map((id) => pda.epoch(id)));
  markets = (keys: PublicKey[]) => this.program.account.market.fetchMultiple(keys);

  /** Builds a transaction that `payer` pays for, signed by this wallet only. */
  async coSign(payer: PublicKey, ...ixs: TransactionInstruction[]) {
    const { blockhash, lastValidBlockHeight } = await this.connection.getLatestBlockhash("confirmed");
    const tx = new Transaction({ feePayer: payer, blockhash, lastValidBlockHeight }).add(...ixs);
    tx.partialSign(this.signer);
    return { transaction: tx.serialize({ requireAllSignatures: false }).toString("base64"), lastValidBlockHeight };
  }

  async send(...ixs: TransactionInstruction[]): Promise<string> {
    const { blockhash, lastValidBlockHeight } = await this.connection.getLatestBlockhash("confirmed");
    const tx = new Transaction({ feePayer: this.signer.publicKey, blockhash, lastValidBlockHeight }).add(
      ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }),
      ...ixs,
    );
    tx.sign(this.signer);
    const signature = await this.connection.sendRawTransaction(tx.serialize());
    await confirm(this.connection, signature, lastValidBlockHeight);
    return signature;
  }
}
