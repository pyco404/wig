import { createTransferCheckedInstruction } from "@solana/spl-token";
import { pda, tokenAmount, wigAta } from "@wig/client";
import type { Chain } from "./chain";
import type { Swapper, Wig } from "./swap";

const log = (msg: string) => console.log(`${new Date().toISOString()} ${msg}`);

export type DistributorOptions = {
  chunks: number;
  /** Lamports left in the wallet for fees. */
  keep: bigint;
  /** Don't bother swapping less than this. */
  minimum: bigint;
  /** Start this long before the epoch ends, spreading the chunks over most of it. */
  leadSeconds: number;
};

/** Splits an amount into equal chunks, with the remainder on the last. */
export function split(total: bigint, chunks: number): bigint[] {
  if (total <= 0n) return [];
  const n = BigInt(Math.max(1, Math.floor(chunks)));
  const each = total / n;
  if (each === 0n) return [total];
  return Array.from({ length: Number(n) }, (_, i) => (BigInt(i) === n - 1n ? total - each * (n - 1n) : each));
}

/**
 * Once per epoch: collects the vault's surplus sweeps from the boost vault, swaps the distribution wallet's SOL into $WIG and deposits it in the boost pot, before the
 * epoch closes. The keeper then funds the closed epoch from the pot.
 */
export class Distributor {
  /** `chain.signer` is the distribution wallet. It should hold nothing but creator fees and surplus sweeps. */
  constructor(private chain: Chain, private swapper: Swapper, private wig: Wig, private opts: DistributorOptions) {}

  /** Moves the boost vault's SOL, from the vault's weekly surplus sweeps and rounding dust, into the distribution wallet. */
  async collect(): Promise<bigint> {
    const { connection, signer, ix } = this.chain;
    const vault = (await connection.getAccountInfo(pda.boostVault(), "confirmed"))!;
    const spare = BigInt(vault.lamports - (await connection.getMinimumBalanceForRentExemption(vault.data.length)));
    // Not worth a transaction fee.
    if (spare < 100_000n) return 0n;
    await this.chain.send(await ix.sweepBoostSol(signer.publicKey, signer.publicKey));
    log(`Collected ${Number(spare) / 1e9} SOL of surplus sweeps`);
    return spare;
  }

  /** Swaps in chunks, `pause` seconds apart. A chunk that fails twice keeps its SOL for the next epoch. */
  async swapAll(pause: number): Promise<void> {
    await this.collect().catch((e) => log(`FAILED collecting surplus sweeps: ${(e as Error).message}. They wait for the next epoch.`));
    const balance = BigInt(await this.chain.connection.getBalance(this.chain.signer.publicKey));
    const spend = balance - this.opts.keep;
    if (spend < this.opts.minimum) return log(`Nothing to swap: ${Number(balance) / 1e9} SOL in the wallet`);
    const chunks = split(spend, this.opts.chunks);
    for (const [i, lamports] of chunks.entries()) {
      if (i > 0) await new Promise((r) => setTimeout(r, pause * 1000));
      const name = `chunk ${i + 1}/${chunks.length} (${Number(lamports) / 1e9} SOL)`;
      try {
        // A retry gets a fresh quote. If the first try landed but wasn't confirmed, the balance shows it.
        const before = await this.chain.connection.getBalance(this.chain.signer.publicKey);
        await this.swapper.swap(lamports).catch(async (e) => {
          log(`Retrying ${name}: ${(e as Error).message}`);
          await new Promise((r) => setTimeout(r, 3000));
          const now = await this.chain.connection.getBalance(this.chain.signer.publicKey);
          if (BigInt(before - now) >= lamports) return "";
          return this.swapper.swap(lamports);
        });
        log(`Swapped ${name}`);
      } catch (e) {
        log(`FAILED ${name}: ${(e as Error).message}. Its SOL waits for the next epoch.`);
      }
    }
  }

  /** Moves all $WIG in the distribution wallet to the boost pot. Returns the raw amount. */
  async deposit(): Promise<bigint> {
    const me = this.chain.signer.publicKey;
    const { mint, tokenProgram, decimals } = this.wig;
    const from = wigAta(mint, me, tokenProgram);
    const info = await this.chain.connection.getAccountInfo(from, "confirmed");
    const amount = info ? tokenAmount(info.data) : 0n;
    if (amount === 0n) return 0n;
    await this.chain.send(createTransferCheckedInstruction(from, mint, pda.boostWig(), me, amount, decimals, [], tokenProgram));
    log(`Deposited ${Number(amount) / 10 ** decimals} $WIG in the boost pot`);
    return amount;
  }

  async runOnce(pause = 0): Promise<bigint> {
    await this.swapAll(pause);
    return this.deposit();
  }

  async run() {
    let done = -1;
    for (;;) {
      try {
        const id = (await this.chain.boostVault()).currentEpoch.toNumber();
        const [epoch] = await this.chain.epochs([id]);
        const left = epoch!.endTs.toNumber() - (await this.chain.now());
        if (id !== done && left <= this.opts.leadSeconds) {
          log(`Epoch ${id} closes in ${Math.round(left)}s`);
          // Leave the last fifth of the time for retries and the deposit.
          await this.runOnce(Math.max(0, (left * 0.8) / this.opts.chunks));
          done = id;
        }
      } catch (e) {
        log(`FAILED distribution: ${(e as Error).message}`);
      }
      await new Promise((r) => setTimeout(r, 30_000));
    }
  }
}
