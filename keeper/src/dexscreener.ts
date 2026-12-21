import { retryFetch } from "./http";

export type Pair = {
  chainId: string; pairAddress: string; baseToken: { address: string }; quoteToken: { address: string; symbol: string };
  priceUsd?: string; priceNative?: string; liquidity?: { usd?: number; quote?: number }; pairCreatedAt?: number;
};

/** Each mint's Solana pools, deepest first. Bonding curves are included, without liquidity. */
export function byDepth(pairs: Pair[]): Map<string, Pair[]> {
  const out = new Map<string, Pair[]>();
  for (const p of pairs) {
    if (p.chainId !== "solana" || !(Number(p.priceUsd) > 0)) continue;
    const list = out.get(p.baseToken.address);
    if (list) list.push(p);
    else out.set(p.baseToken.address, [p]);
  }
  for (const list of out.values()) list.sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0));
  return out;
}

const get = async <T>(path: string): Promise<T> => {
  const res = await retryFetch(`https://api.dexscreener.com/${path}`);
  if (!res.ok) throw new Error(`DexScreener: HTTP ${res.status}`);
  return res.json() as Promise<T>;
};

const COMMON = new Set([
  "So11111111111111111111111111111111111111112", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);
/**
 * Whether a token's top pool may be hiding a better one. DexScreener ranks pools by the value it claims for them, and
 * anyone can inflate that by pairing the token with a worthless one, or by putting nearly everything on one side.
 */
export function doubtful(p: Pair): boolean {
  const quoteUsd = Number(p.priceUsd) / Number(p.priceNative);
  const { usd = 0, quote = 0 } = p.liquidity ?? {};
  return !COMMON.has(p.quoteToken.address) || !(usd <= 3 * 2 * quote * quoteUsd);
}

/** Every pool of each mint. One request each, so only for the ones that need it. */
export async function allPools(mints: string[]): Promise<Map<string, Pair[]>> {
  return byDepth((await Promise.all(mints.map((m) => get<Pair[]>(`token-pairs/v1/solana/${m}`)))).flat());
}

/** USD price in particular pools, by pool address. */
export async function poolPrices(addresses: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (let i = 0; i < addresses.length; i += 30) {
    const { pairs } = await get<{ pairs: Pair[] | null }>(`latest/dex/pairs/solana/${addresses.slice(i, i + 30).join(",")}`);
    for (const p of pairs ?? []) if (Number(p.priceUsd) > 0) out.set(p.pairAddress, Number(p.priceUsd));
  }
  return out;
}

/** The top pool of each mint: this endpoint only returns one. */
export async function pools(mints: string[]): Promise<Map<string, Pair[]>> {
  const batches: Promise<Pair[]>[] = [];
  for (let i = 0; i < mints.length; i += 30) {
    batches.push(
      get<Pair[]>(`tokens/v1/solana/${mints.slice(i, i + 30).join(",")}`),
    );
  }
  return byDepth((await Promise.all(batches)).flat());
}
