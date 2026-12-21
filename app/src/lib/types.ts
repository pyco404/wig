import type { SideName, StatusName } from "@wig/client";

export type Token = {
  mint: string; symbol: string; name: string; icon: string | null; price: number | null;
  liquidity: number | null; change24h: number | null; createdAt: number | null;
};

export type Round = {
  key: string; mint: string; duration: number; id: number; status: StatusName;
  openTs: number; lockTs: number; endTs: number; settledTs: number; startPrice: number; endPrice: number;
  atRisk: Record<SideName, bigint>; count: Record<SideName, number>; owed: bigint; boostEpoch: number | null;
};

export type Position = {
  key: string; round: string; user: string; side: SideName; stake: bigint; atRisk: bigint; eligible: bigint;
  risk: number; claimed: boolean; payout: bigint; boostEpoch: number | null; boostClaimed: boolean;
  boostPaid: bigint; placedTs: number;
};

export type Epoch = {
  id: number; endTs: number; totalAtRisk: bigint; pot: bigint; funded: boolean; expired: boolean; claimDeadline: number;
};
