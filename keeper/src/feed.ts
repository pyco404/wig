export type Price = { usd: number; source: "Pyth" | "Jupiter" | "curve" };
export type Feed = {
  solUsd: number;
  /** Prices that passed the check. */
  agreed: Map<string, number>;
  rejected: { mint: string; price?: Price; reference?: number }[];
};

/** Relative distance of a price from its reference, or null if either is unusable. */
export function divergence(price: number | undefined, reference: number | undefined): number | null {
  if (!price || !reference || !(price > 0) || !(reference > 0)) return null;
  return Math.abs(price / reference - 1);
}

export type Sources = Record<"pyth" | "jupiter" | "pools" | "curves", Map<string, number>>;
/**
 * Two sources always have to agree. The price is Jupiter's, or the bonding curve's when Jupiter has none. The
 * reference is the token's deepest pool on DexScreener, or the curve when that is missing and isn't the price.
 * Majors are priced by Pyth and checked against Jupiter. Without Pyth they are treated like any other token.
 */
export function sources(mint: string, from: Sources) {
  const [jup, pool, curve, pyth] = [from.jupiter.get(mint), from.pools.get(mint), from.curves.get(mint), from.pyth.get(mint)];
  if (pyth) return { price: { usd: pyth, source: "Pyth" } as Price, reference: jup ?? pool };
  const price: Price | undefined = jup ? { usd: jup, source: "Jupiter" } : curve ? { usd: curve, source: "curve" } : undefined;
  return { price, reference: pool ?? (jup ? curve : undefined) };
}

export function vet(mints: string[], from: Sources, maxDivergence: number) {
  const agreed: Feed["agreed"] = new Map();
  const rejected: Feed["rejected"] = [];
  for (const mint of mints) {
    const { price, reference } = sources(mint, from);
    const d = divergence(price?.usd, reference);
    if (d !== null && d <= maxDivergence) agreed.set(mint, price!.usd);
    else rejected.push({ mint, price, reference });
  }
  return { agreed, rejected };
}
