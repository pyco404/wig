import { createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction } from "@solana/spl-token";
import { type Connection, type Keypair, type PublicKey, SystemProgram, Transaction, VersionedTransaction } from "@solana/web3.js";
import { WIG_PRICE_SCALE, wigAta } from "@wig/client";
import { retryFetch } from "./http";
import { WSOL } from "./jupiter";

export const MAX_SLIPPAGE_BPS = 100;

export type Wig = { mint: PublicKey; tokenProgram: PublicKey; decimals: number };
/** Swaps SOL from the distribution wallet into $WIG in the same wallet. */
export type Swapper = { swap(lamports: bigint): Promise<string> };

export type Quote = { outAmount: string; otherAmountThreshold: string; slippageBps: number; priceImpactPct: string };

/** Throws unless a quote honours the 1% limit, on both slippage and the price impact of our own trade. */
export function checkQuote(q: Quote) {
  if (!(q.slippageBps <= MAX_SLIPPAGE_BPS)) throw new Error(`Quote allows ${q.slippageBps} bps slippage`);
  const [out, least] = [BigInt(q.outAmount), BigInt(q.otherAmountThreshold)];
  if (out <= 0n || least * 10_000n < out * BigInt(10_000 - MAX_SLIPPAGE_BPS) - 10_000n) throw new Error("Quote's minimum output is too low");
  const impact = Number(q.priceImpactPct);
  if (!(impact <= MAX_SLIPPAGE_BPS / 10_000)) throw new Error(`Price impact ${(impact * 100).toFixed(2)}% is over 1%`);
}

/** Real swaps through Jupiter's best route. Jupiter only has mainnet liquidity. */
export class JupiterSwapper implements Swapper {
  constructor(private connection: Connection, private wallet: Keypair, private wig: Wig, private apiKey: string | null) {}

  private async api<T>(path: string, body?: object): Promise<T> {
    const res = await retryFetch(`https://api.jup.ag/swap/v1/${path}`, {
      method: body ? "POST" : "GET",
      headers: { "content-type": "application/json", ...(this.apiKey ? { "x-api-key": this.apiKey } : {}) },
      body: body && JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Jupiter ${path.split("?")[0]}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    return res.json() as Promise<T>;
  }

  /** Quotes and builds the swap transaction without signing it. */
  async build(lamports: bigint, owner: PublicKey = this.wallet.publicKey) {
    const quote = await this.api<Quote>(
      `quote?inputMint=${WSOL}&outputMint=${this.wig.mint}&amount=${lamports}&slippageBps=${MAX_SLIPPAGE_BPS}`,
    );
    checkQuote(quote);
    const { swapTransaction, lastValidBlockHeight } = await this.api<{ swapTransaction: string; lastValidBlockHeight: number }>("swap", {
      quoteResponse: quote, userPublicKey: owner.toBase58(), wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true,
    });
    return { quote, lastValidBlockHeight, tx: VersionedTransaction.deserialize(Buffer.from(swapTransaction, "base64")) };
  }

  async swap(lamports: bigint): Promise<string> {
    const { tx, lastValidBlockHeight } = await this.build(lamports);
    tx.sign([this.wallet]);
    const signature = await this.connection.sendRawTransaction(tx.serialize());
    const { value } = await this.connection.confirmTransaction(
      { signature, blockhash: tx.message.recentBlockhash, lastValidBlockHeight }, "confirmed",
    );
    if (value.err) throw new Error(`Swap ${signature} failed: ${JSON.stringify(value.err)}`);
    return signature;
  }
}

/** Devnet and localnet: trades with a wallet that holds test $WIG, at the on-chain $WIG price. */
export class TestSwapper implements Swapper {
  constructor(
    private connection: Connection, private wallet: Keypair, private dealer: Keypair, private wig: Wig,
    private wigPrice: () => Promise<bigint>,
  ) {}

  async swap(lamports: bigint): Promise<string> {
    const price = await this.wigPrice();
    if (price === 0n) throw new Error("No $WIG price on-chain yet");
    const out = (lamports * 10n ** BigInt(this.wig.decimals) * BigInt(WIG_PRICE_SCALE)) / price;
    const [me, dealer, { mint, tokenProgram, decimals }] = [this.wallet.publicKey, this.dealer.publicKey, this.wig];
    const [mine, theirs] = [wigAta(mint, me, tokenProgram), wigAta(mint, dealer, tokenProgram)];
    const { blockhash, lastValidBlockHeight } = await this.connection.getLatestBlockhash("confirmed");
    const tx = new Transaction({ feePayer: me, blockhash, lastValidBlockHeight }).add(
      createAssociatedTokenAccountIdempotentInstruction(me, mine, me, mint, tokenProgram),
      SystemProgram.transfer({ fromPubkey: me, toPubkey: dealer, lamports }),
      createTransferCheckedInstruction(theirs, mint, mine, dealer, out, decimals, [], tokenProgram),
    );
    tx.sign(this.wallet, this.dealer);
    const signature = await this.connection.sendRawTransaction(tx.serialize());
    const { value } = await this.connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
    if (value.err) throw new Error(`Swap ${signature} failed: ${JSON.stringify(value.err)}`);
    return signature;
  }
}
