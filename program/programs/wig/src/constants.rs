use crate::state::{
    BoostTier,
    Category::{self, *},
};
use anchor_lang::prelude::*;

#[constant]
pub const CONFIG_SEED: &[u8] = b"config";
#[constant]
pub const MARKET_SEED: &[u8] = b"market";
#[constant]
pub const ROUND_SEED: &[u8] = b"round";
#[constant]
pub const VAULT_SEED: &[u8] = b"vault";
#[constant]
pub const POSITION_SEED: &[u8] = b"position";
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

/// Token prices are USD scaled by 1e12. (Too big a literal for `#[constant]`.)
pub const PRICE_SCALE: u64 = 1_000_000_000_000;
/// `Config::wig_price` is lamports per whole $WIG, scaled by 1e6.
#[constant]
pub const WIG_PRICE_SCALE: u64 = 1_000_000;

pub const MINUTE: i64 = 60;
pub const HOUR: i64 = 3_600;
pub const DAY: i64 = 86_400;

/// The expiries each kind of token gets, and the Up move at which winnings stop growing, in basis points: 10_000 is
/// +100%. The matching Down move is the same distance in logs: -50% for +100%. These are the defaults for
/// `Config::max_move_bps`, in the same order.
pub const CAPS: [(Category, i64, u16); 10] = [
    (New, 15 * MINUTE, 2_500),
    (New, HOUR, 5_000),
    (New, 4 * HOUR, 10_000),
    (Established, HOUR, 2_000),
    (Established, 4 * HOUR, 4_000),
    (Established, DAY, 10_000),
    (Majors, HOUR, 200),
    (Majors, 4 * HOUR, 500),
    (Majors, DAY, 1_000),
    (Majors, 7 * DAY, 2_000),
];
/// A move factor of 1: the price moved as far as the cap, or further.
pub const FACTOR_ONE: u64 = 1_000_000_000_000;
/// Calls never stay open longer than this.
pub const MAX_OPEN: i64 = HOUR;
pub const RISK_STEP: u8 = 5;

/// Default limit on the value of boost one wallet can receive per epoch: 5 SOL. (Too big a literal for `#[constant]`.)
pub const DEFAULT_MAX_BOOST_PER_EPOCH: u64 = 5_000_000_000;
/// Boost on one win is worth at most half of that win.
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
/// Share of a winner's winnings that goes to the boost vault, in basis points: 1%.
#[constant]
pub const DEFAULT_WIN_FEE_BPS: u16 = 100;
/// The admin can't set it above 3%.
#[constant]
pub const MAX_WIN_FEE_BPS: u16 = 300;
/// How long winners can claim boost after an epoch is funded.
#[constant]
pub const BOOST_CLAIM_WINDOW: i64 = 7 * DAY;

#[cfg(not(feature = "short-rounds"))]
mod timing {
    pub const MIN_OPEN: i64 = 3 * super::MINUTE;
    pub const EPOCH_LENGTH: i64 = super::DAY;
    pub const EXTRA_DURATION: Option<i64> = None;
}
#[cfg(feature = "short-rounds")]
mod timing {
    pub const MIN_OPEN: i64 = 12;
    pub const EPOCH_LENGTH: i64 = 45;
    pub const EXTRA_DURATION: Option<i64> = Some(15);
}
pub use timing::*;
