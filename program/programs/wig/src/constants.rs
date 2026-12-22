use crate::state::{BoostTier, HouseParams};
use anchor_lang::prelude::*;

#[constant]
pub const CONFIG_SEED: &[u8] = b"config";
#[constant]
pub const HOUSE_SEED: &[u8] = b"house";
#[constant]
pub const EXPOSURE_SEED: &[u8] = b"exposure";
#[constant]
pub const CALL_SEED: &[u8] = b"call";
#[constant]
pub const BOOST_VAULT_SEED: &[u8] = b"boost_vault";
#[constant]
pub const EPOCH_SEED: &[u8] = b"epoch";
#[constant]
pub const HOLDING_SEED: &[u8] = b"holding";
#[constant]
pub const BOOST_WIG_SEED: &[u8] = b"boost_wig";
#[constant]
pub const BOOST_CLAIM_SEED: &[u8] = b"boost_claim";

/// Signed quotes start with this, so a signature over anything else can't pass for one.
#[constant]
pub const QUOTE_DOMAIN: &[u8] = b"wig:quote:v1";

/// Token prices are USD scaled by 1e12. (Too big a literal for `#[constant]`.)
pub const PRICE_SCALE: u64 = 1_000_000_000_000;
/// `Config::wig_price` is lamports per whole $WIG, scaled by 1e6.
#[constant]
pub const WIG_PRICE_SCALE: u64 = 1_000_000;
/// Multipliers are in basis points of 1x.
#[constant]
pub const MULTIPLIER_ONE: u32 = 10_000;

pub const MINUTE: i64 = 60;
pub const HOUR: i64 = 3_600;
pub const DAY: i64 = 86_400;
pub const WEEK: i64 = 7 * DAY;

/// Deadlines a call can have.
pub const DURATIONS: [i64; 6] = [HOUR, 2 * HOUR, 4 * HOUR, 6 * HOUR, 12 * HOUR, DAY];
pub const RISK_STEP: u8 = 5;
/// A quote is good for this long, at most.
#[constant]
pub const MAX_QUOTE_TTL: i64 = 60;

pub const DEFAULT_HOUSE_PARAMS: HouseParams = HouseParams {
    max_multiplier_bps: 15 * MULTIPLIER_ONE,
    max_payout_bps: 100,
    max_token_open_bps: 500,
    max_total_open_bps: 3_000,
    max_token_daily_bps: 300,
    min_reserve: 100_000_000_000,
    reserve_multiple_pct: 200,
    surplus_share_bps: 5_000,
    sweep_interval: WEEK,
    min_hit_delay: 15 * MINUTE,
    settle_grace: DAY,
    paused: false,
};
/// The admin can't raise these past what was agreed.
pub const MAX_MULTIPLIER_BPS: u32 = 50 * MULTIPLIER_ONE;
#[cfg(not(feature = "devnet"))]
pub const MAX_PAYOUT_BPS: u16 = 500;
/// Devnet testing only: the admin may let one call pay up to 10% of the vault. Never in a mainnet build.
#[cfg(feature = "devnet")]
pub const MAX_PAYOUT_BPS: u16 = 1_000;
pub const MAX_TOTAL_OPEN_BPS: u16 = 5_000;

/// Default limit on the value of boost one wallet can receive per epoch: 5 SOL. (Too big a literal for `#[constant]`.)
pub const DEFAULT_MAX_BOOST_PER_EPOCH: u64 = 5_000_000_000;
/// Boost on one call is worth at most half of its payout.
pub const DEFAULT_MAX_BOOST_RATIO_BPS: u16 = 5_000;
/// Boost multipliers by share of all $WIG held: 1.25x from 0.01%, 1.5x from 0.1%, 2x from 0.5%. Below that, 1x.
pub const DEFAULT_BOOST_TIERS: [BoostTier; 3] = [
    BoostTier { min_bps: 1, multiplier_pct: 125 },
    BoostTier { min_bps: 10, multiplier_pct: 150 },
    BoostTier { min_bps: 50, multiplier_pct: 200 },
];
/// No tier can go above 2x.
#[constant]
pub const MAX_MULTIPLIER_PCT: u8 = 200;
/// How long winners can claim boost after an epoch is funded.
#[constant]
pub const BOOST_CLAIM_WINDOW: i64 = 7 * DAY;

#[cfg(not(feature = "short-rounds"))]
mod timing {
    pub const EPOCH_LENGTH: i64 = super::DAY;
    /// An extra deadline allowed for local end-to-end runs.
    pub const EXTRA_DURATION: Option<i64> = None;
}
#[cfg(feature = "short-rounds")]
mod timing {
    pub const EPOCH_LENGTH: i64 = 45;
    pub const EXTRA_DURATION: Option<i64> = Some(20);
}
pub use timing::*;
