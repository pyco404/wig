import type { Category } from "@wig/client";
import type { JupiterToken } from "./jupiter";
import { MAJORS } from "./majors";

/** `new` and `established` are filtered from Jupiter's most traded tokens. `majors` is a fixed list. */
export type { Category };

export const volume = (t: JupiterToken) => (t.stats24h?.buyVolume ?? 0) + (t.stats24h?.sellVolume ?? 0);

/** Tokens from any launchpad or DEX that are the right age. Tokens without a first pool have no known age. */
export function aged(tokens: JupiterToken[], now: number, rules: { minAgeMinutes: number; maxAgeDays: number }): JupiterToken[] {
  return tokens.filter((t) => {
    if (!t.firstPool) return false;
    const minutes = (now - Date.parse(t.firstPool.createdAt) / 1000) / 60;
    return minutes >= rules.minAgeMinutes && minutes <= rules.maxAgeDays * 24 * 60;
  });
}

export type Rules = { minAgeMinutes: number; maxAgeDays: number; minLiquidityUsd: number; establishedLiquidityUsd: number; establishedVolumeUsd: number };

/**
 * Splits tokens into new and established, busiest first over 24 hours. Liquidity is only a first cut here,
 * at half the limit: Jupiter counts it differently from the keeper, which measures it properly afterwards.
 */
export function shortlist(tokens: JupiterToken[], now: number, rules: Rules): { fresh: JupiterToken[]; established: JupiterToken[] } {
  const usable = tokens.filter((t) => !MAJORS[t.id] && !isStable(t)).sort((a, b) => volume(b) - volume(a));
  const fresh = aged(usable, now, rules);
  const isNew = new Set(aged(usable, now, { ...rules, minAgeMinutes: 0 }));
  const deep = (least: number) => (t: JupiterToken) => (t.liquidity ?? 0) >= least / 2;
  return {
    fresh: fresh.filter(deep(rules.minLiquidityUsd)),
    established: usable.filter((t) => t.firstPool && !isNew.has(t) && volume(t) >= rules.establishedVolumeUsd).filter(deep(rules.establishedLiquidityUsd)),
  };
}

/**
 * The liquidity floor. Every way a token can get a new round goes through this: automatic tracking, tokens people
 * called, and rounds people open themselves. Unknown liquidity fails. Majors aren't priced from a pool, so they pass.
 */
export const isLiquid = (t: { category: Category; liquidityUsd: number | null } | undefined, minLiquidityUsd: number) =>
  !!t && (t.category === "majors" || (t.liquidityUsd ?? 0) >= minLiquidityUsd);

/**
 * Which tokens get rolling rounds. Tokens that aren't `liquid` are out, however they were added. Over the limit, the
 * least recently called and then the least traded are left out.
 */
export function trackedSet(majors: string[], called: Map<string, number>, auto: string[], liquid: (mint: string) => boolean, now: number, keep: number, max: number): string[] {
  const recent = [...called].filter(([, at]) => now - at < keep).sort((a, b) => b[1] - a[1]).map(([mint]) => mint);
  return [...new Set([...majors, ...[...recent, ...auto].filter(liquid)])].slice(0, max);
}

/** Dollar stablecoins, whose rounds would be decided by noise. Jupiter doesn't tag them all, so this goes by price. */
export const isStable = (t: JupiterToken) =>
  Math.abs((t.usdPrice ?? 0) - 1) < 0.02 && Math.abs(t.stats24h?.priceChange ?? 0) < 0.5;
