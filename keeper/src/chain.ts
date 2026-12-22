import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  ComputeBudgetProgram, PublicKey, SYSVAR_CLOCK_PUBKEY, Transaction, type Connection, type Keypair,
  type TransactionInstruction,
} from "@solana/web3.js";
import { callFilters, type CallAccount, type CallStatusName, confirm, getProgram, instructions, pda, tokenAmount, wigAta } from "@wig/client";

/** Token accounts start with mint (32 bytes), owner (32), amount (8). */
const OWNER_AND_AMOUNT = { offset: 32, length: 40 };

export type CallRow = { key: PublicKey; account: CallAccount };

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

  async calls(status: CallStatusName): Promise<CallRow[]> {
    const rows = await this.program.account.call.all([callFilters.status(status)]);
    return rows.map((r) => ({ key: r.publicKey, account: r.account }));
  }

  /** Finished calls that still reserve $WIG. */
  async reservingCalls(): Promise<CallRow[]> {
    const rows = await this.program.account.call.all([callFilters.reserving()]);
    return rows.filter((r) => !("open" in r.account.status)).map((r) => ({ key: r.publicKey, account: r.account }));
  }

  house = () => this.program.account.house.fetch(pda.house());

  /** The house and its capital: its balance less rent and the stakes of open calls. */
  async vault() {
    const [house, info] = await Promise.all([this.house(), this.connection.getAccountInfo(pda.house())]);
    const rent = BigInt(await this.connection.getMinimumBalanceForRentExemption(info!.data.length));
    const balance = BigInt(info!.lamports);
    const capital = balance - rent - BigInt(house.openStake.toString());
    return { house, balance, capital: capital > 0n ? capital : 0n };
  }

  /** Who paid for `user`'s oldest transaction on this cluster, if not the wallet itself and its history is short enough to reach. */
  async firstFunder(user: string, maxPages = 3): Promise<string | null> {
    const key = new PublicKey(user);
    let before: string | undefined;
    for (let page = 0; page < maxPages; page++) {
      const rows = await this.connection.getSignaturesForAddress(key, { limit: 1000, before });
      if (!rows.length) break;
      before = rows.at(-1)!.signature;
      if (rows.length === 1000 && page === maxPages - 1) return null;
      if (rows.length < 1000) break;
    }
    if (!before) return null;
    const tx = await this.connection.getParsedTransaction(before, { maxSupportedTransactionVersion: 0 });
    const payer = tx?.transaction.message.accountKeys.find((k) => k.signer)?.pubkey.toBase58() ?? null;
    return payer === user ? null : payer;
  }

  /** A transaction for `payer` to sign and send. Nothing is signed here. */
  async unsigned(payer: PublicKey, ...ixs: TransactionInstruction[]) {
    const { blockhash, lastValidBlockHeight } = await this.connection.getLatestBlockhash("confirmed");
    const tx = new Transaction({ feePayer: payer, blockhash, lastValidBlockHeight }).add(...ixs);
    return { transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"), lastValidBlockHeight };
  }
  exposures = (mints: PublicKey[]) => this.program.account.exposure.fetchMultiple(mints.map((m) => pda.exposure(m)));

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
    const callers = (await this.program.account.call.all()).map((c) => c.account.user.toBase58());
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
