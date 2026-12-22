import type { Category, SideName, StatusName } from "@wig/client";

export type { Category };

/** Where a token was launched. `icon` is a path on this site. */
export type Launchpad = { name: string; slug: string; icon: string; url: string };

export type Token = {
  mint: string; symbol: string; name: string; icon: string | null; price: number | null;
  /** USD, as the keeper measured it. Jupiter's figure for tokens the keeper doesn't know. */
  liquidity: number | null; change24h: number | null; createdAt: number | null;
  /** At or above the liquidity floor. Tokens below it get no new rounds. */
  liquid: boolean; category: Category; volume24h: number;
  /** Both null for majors, and for tokens the keeper doesn't know. */
  launchpad: Launchpad | null; quote: { mint: string; symbol: string } | null;
};

export type Round = {
  key: string; mint: string; duration: number; id: number; status: StatusName;
  openTs: number; lockTs: number; endTs: number; settledTs: number; startPrice: number; endPrice: number;
  /** `weight`: at-risk of the callers who hold $WIG, times their boost multipliers. */
  atRisk: Record<SideName, bigint>; weight: Record<SideName, bigint>; count: Record<SideName, number>; owed: bigint; boostEpoch: number | null;
  /** Share of winnings that goes to the boost pot. Fixed when the round opened; 0 for rounds from before the fee. */
  winFeeBps: number;
  /** The Up move that wins the most, in basis points. Fixed when the round opened; 0 for old rounds, which are refunded. */
  maxMoveBps: number;
  /** How far the price went towards that, 0 to FACTOR_ONE. 0 until settled. */
  factor: bigint;
};

export type Position = {
  key: string; round: string; user: string; side: SideName; stake: bigint; atRisk: bigint;
  risk: number; claimed: boolean; payout: bigint; boostEpoch: number | null; boostClaimed: boolean;
  boostPaid: bigint; placedTs: number;
  /** Lamports of $WIG value the call reserves for boost, and the boost multiplier in percent when it was placed. */
  eligible: bigint; released: boolean; multiplier: number;
};

export type Epoch = {
  id: number; endTs: number; /** Lamports won by everyone, and by those who hold $WIG times their multipliers. */
  totalWin: bigint; totalWeight: bigint; pot: bigint; funded: boolean; expired: boolean; claimDeadline: number;
};
