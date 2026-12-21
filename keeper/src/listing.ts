import type { JupiterToken } from "./jupiter";

export type ListingRules = { minAgeMinutes: number; maxAgeDays: number; minLiquiditySol: number };

const volume1h = (t: JupiterToken) => (t.stats1h?.buyVolume ?? 0) + (t.stats1h?.sellVolume ?? 0);

/** Tokens from any Solana DEX that are the right age and liquid enough, busiest first. */
export function eligible(tokens: JupiterToken[], solUsd: number, now: number, rules: ListingRules): JupiterToken[] {
  return tokens
    .filter((t) => {
      if (!t.firstPool) return false;
      const ageMinutes = (now - Date.parse(t.firstPool.createdAt) / 1000) / 60;
      return (
        ageMinutes >= rules.minAgeMinutes &&
        ageMinutes <= rules.maxAgeDays * 24 * 60 &&
        (t.liquidity ?? 0) / solUsd >= rules.minLiquiditySol
      );
    })
    .sort((a, b) => volume1h(b) - volume1h(a));
}
