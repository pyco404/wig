import { retryFetch } from "./http";

export type Pair = { chainId: string; baseToken: { address: string }; priceUsd?: string; liquidity?: { usd?: number } };

/** USD price of each mint in its most liquid pool, whichever Solana DEX that is on. */
export function deepestPoolPrices(pairs: Pair[]): Map<string, number> {
  const best = new Map<string, { price: number; liquidity: number }>();
  for (const p of pairs) {
    const [price, liquidity] = [Number(p.priceUsd), p.liquidity?.usd ?? 0];
    if (p.chainId !== "solana" || !(price > 0)) continue;
    const mint = p.baseToken.address;
    if (liquidity > (best.get(mint)?.liquidity ?? -1)) best.set(mint, { price, liquidity });
  }
  return new Map([...best].map(([mint, b]) => [mint, b.price]));
}

export async function poolPrices(mints: string[]): Promise<Map<string, number>> {
  const batches: Promise<Pair[]>[] = [];
  for (let i = 0; i < mints.length; i += 30) {
    batches.push(
      retryFetch(`https://api.dexscreener.com/tokens/v1/solana/${mints.slice(i, i + 30).join(",")}`).then((res) => {
        if (!res.ok) throw new Error(`DexScreener: HTTP ${res.status}`);
        return res.json() as Promise<Pair[]>;
      }),
    );
  }
  return deepestPoolPrices((await Promise.all(batches)).flat());
}
