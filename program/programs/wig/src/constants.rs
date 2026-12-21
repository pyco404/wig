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

pub const HOUR: i64 = 3_600;
pub const DAY: i64 = 86_400;

/// Allowed round durations: 1h, 4h, 24h, 7d, 30d.
pub const DURATIONS: [i64; 5] = [HOUR, 4 * HOUR, DAY, 7 * DAY, 30 * DAY];
pub const RISK_STEP: u8 = 5;

/// Default limit on the value of boost one wallet can receive per epoch: 5 SOL. (Too big a literal for `#[constant]`.)
pub const DEFAULT_MAX_BOOST_PER_EPOCH: u64 = 5_000_000_000;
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
    pub const MIN_OPEN: i64 = 15 * 60;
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
