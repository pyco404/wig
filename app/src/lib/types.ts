import type { CallStatusName, SideName } from "@wig/client";

/** `new` and `established` come from Jupiter's most traded tokens, by age. `majors` is a fixed list. */
export type Category = "new" | "established" | "majors";

/** Where a token was launched. `icon` is a path on this site. */
export type Launchpad = { name: string; slug: string; icon: string; url: string };

export type Token = {
  mint: string; symbol: string; name: string; icon: string | null; price: number | null;
  /** USD, as the keeper measured it. Jupiter's figure for tokens the keeper doesn't know. */
  liquidity: number | null; change24h: number | null; createdAt: number | null;
  /** At or above the liquidity floor for calls. */
  liquid: boolean; category: Category; volume24h: number;
  /** Both null for majors, and for tokens the keeper doesn't know. */
  launchpad: Launchpad | null; quote: { mint: string; symbol: string } | null;
};

/** A call, from the chain while it exists and from the keeper's log after it's closed. Prices in USD, amounts in lamports. */
export type Call = {
  key: string; user: string; mint: string; side: SideName; status: CallStatusName;
  entry: number; target: number; placedTs: number; deadlineTs: number; settledTs: number; hitTs: number | null;
  stake: bigint; atRisk: bigint; risk: number; multiplier: number; chance: number; payout: bigint; paid: bigint;
  /** Lamports of $WIG value the call reserves for boost, and the boost multiplier in percent when it was placed. */
  eligible: bigint; released: boolean; boostMultiplier: number; boostEpoch: number | null; boostClaimed: boolean; boostPaid: bigint;
  /** False once the call's account is closed: only the keeper's log has it. */
  onChain: boolean;
};

export type Epoch = {
  id: number; endTs: number; /** Lamports won by everyone, and by those who hold $WIG times their multipliers. */
  totalWin: bigint; totalWeight: bigint; pot: bigint; funded: boolean; expired: boolean; claimDeadline: number;
};

/** One point of the target slider, from the keeper's odds. `maxPayout`: lamports. */
export type CurvePoint = { target: number; chance: number; multiplier: number; maxPayout: string };
export type Odds = {
  mint: string; tier: string; entry: number; sigma: number; at: number;
  /** Under a day of price history: odds from other young tokens, less certain. */
  young: boolean;
  curves: Record<SideName, Record<number, CurvePoint[]>>;
};

export type Vault = {
  balance: number; capital: number; openLiability: number; openStake: number; calls: number; hits: number; kept: number; paid: number;
  profit: number; edge: number | null; swept: number; deposited: number; withdrawn: number; shownChance: number | null; hitRate: number | null;
  /** Calls the shown chance is checked over; young tokens are counted apart. */
  calibrated: number;
  young: { calls: number; shownChance: number | null; hitRate: number | null };
  limits: {
    maxPayoutPct: number; maxTokenOpenPct: number; maxTotalOpenPct: number; maxTokenDailyPct: number; maxMultiplier: number; paused: boolean;
    youngPayoutPct: number;
  };
};
export type Leader = { user: string; calls: number; hits: number; profit: number; staked: number };
