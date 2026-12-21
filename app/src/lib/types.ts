import type { SideName, StatusName } from "@wig/client";

export type Category = "new" | "established" | "majors";

export type Token = {
  mint: string; symbol: string; name: string; icon: string | null; price: number | null;
  /** USD, as the keeper measured it. Jupiter's figure for tokens the keeper doesn't know. */
  liquidity: number | null; change24h: number | null; createdAt: number | null;
  /** At or above the liquidity floor. Tokens below it get no new rounds. */
  liquid: boolean; category: Category; volume24h: number;
};

export type Round = {
  key: string; mint: string; duration: number; id: number; status: StatusName;
  openTs: number; lockTs: number; endTs: number; settledTs: number; startPrice: number; endPrice: number;
  atRisk: Record<SideName, bigint>; count: Record<SideName, number>; owed: bigint; boostEpoch: number | null;
  /** Share of winnings that goes to the boost pot. Fixed when the round opened; 0 for rounds from before the fee. */
  winFeeBps: number;
};

export type Position = {
  key: string; round: string; user: string; side: SideName; stake: bigint; atRisk: bigint; eligible: bigint;
  risk: number; claimed: boolean; payout: bigint; boostEpoch: number | null; boostClaimed: boolean;
  boostPaid: bigint; placedTs: number;
};

export type Epoch = {
  id: number; endTs: number; totalAtRisk: bigint; pot: bigint; funded: boolean; expired: boolean; claimDeadline: number;
};
