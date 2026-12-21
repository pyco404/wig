import { poolPrices } from "./dexscreener";
import { usdPrices, WSOL } from "./jupiter";

export type Feed = {
  solUsd: number;
  /** Jupiter prices that passed the check. */
  agreed: Map<string, number>;
  rejected: { mint: string; price?: number; reference?: number }[];
};
export type ReadPrices = (mints: string[]) => Promise<Feed>;

/** Relative distance of a price from its reference, or null if either is unusable. */
export function divergence(price: number | undefined, reference: number | undefined): number | null {
  if (!price || !reference || !(price > 0) || !(reference > 0)) return null;
  return Math.abs(price / reference - 1);
}

/** Jupiter's price for each mint, dropped when the deepest DEX pool disagrees by more than `maxDivergence`. */
export function vet(mints: string[], jupiter: Map<string, number>, pools: Map<string, number>, maxDivergence: number) {
  const agreed: Feed["agreed"] = new Map();
  const rejected: Feed["rejected"] = [];
  for (const mint of mints) {
    const [price, reference] = [jupiter.get(mint), pools.get(mint)];
    const d = divergence(price, reference);
    if (d !== null && d <= maxDivergence) agreed.set(mint, price!);
    else rejected.push({ mint, price, reference });
  }
  return { agreed, rejected };
}

export async function readFeed(mints: string[], maxDivergence: number): Promise<Feed> {
  const [jupiter, pools] = await Promise.all([usdPrices([WSOL, ...mints]), poolPrices(mints)]);
  const solUsd = jupiter.get(WSOL);
  if (!solUsd) throw new Error("No SOL price");
  return { solUsd, ...vet(mints, jupiter, pools, maxDivergence) };
}
