import {
  ComputeBudgetProgram, PublicKey, SYSVAR_CLOCK_PUBKEY, Transaction, type Connection, type Keypair,
  type TransactionInstruction,
} from "@solana/web3.js";
import { getProgram, instructions, pda, positionFilters, roundFilters, variant, type RoundAccount, type StatusName } from "@wig/client";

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

  config = () => this.program.account.config.fetch(pda.config());
  boostVault = () => this.program.account.boostVault.fetch(pda.boostVault());
  epochs = (ids: number[]) => this.program.account.boostEpoch.fetchMultiple(ids.map((id) => pda.epoch(id)));
  markets = (keys: PublicKey[]) => this.program.account.market.fetchMultiple(keys);

  async send(...ixs: TransactionInstruction[]): Promise<string> {
    const { blockhash, lastValidBlockHeight } = await this.connection.getLatestBlockhash("confirmed");
    const tx = new Transaction({ feePayer: this.signer.publicKey, blockhash, lastValidBlockHeight }).add(
      ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }),
      ...ixs,
    );
    tx.sign(this.signer);
    const signature = await this.connection.sendRawTransaction(tx.serialize());
    const { value } = await this.connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
    if (value.err) throw new Error(`${signature} failed: ${JSON.stringify(value.err)}`);
    return signature;
  }
}
