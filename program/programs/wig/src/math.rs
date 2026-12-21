use crate::{constants::*, error::WigError, state::{BoostTier, Category}};
use anchor_lang::prelude::*;

/// floor(a * b / d) with a u128 intermediate.
pub fn mul_div(a: u64, b: u64, d: u64) -> Result<u64> {
    let v = (a as u128)
        .checked_mul(b as u128)
        .and_then(|v| v.checked_div(d as u128))
        .ok_or(WigError::MathOverflow)?;
    u64::try_from(v).map_err(|_| WigError::MathOverflow.into())
}

/// ceil(a * b / d) with a u128 intermediate.
pub fn mul_div_up(a: u64, b: u64, d: u64) -> Result<u64> {
    u64::try_from((a as u128 * b as u128).div_ceil(d as u128)).map_err(|_| WigError::MathOverflow.into())
}

pub fn add(a: u64, b: u64) -> Result<u64> {
    a.checked_add(b).ok_or_else(|| WigError::MathOverflow.into())
}

pub fn sub(a: u64, b: u64) -> Result<u64> {
    a.checked_sub(b).ok_or_else(|| WigError::MathOverflow.into())
}

pub fn add_ts(a: i64, b: i64) -> Result<i64> {
    a.checked_add(b).ok_or_else(|| WigError::MathOverflow.into())
}

/// Time calls stay open: 25% of the duration, but at least 3 minutes and at most an hour.
pub fn open_window(duration: i64) -> i64 {
    (duration / 4).clamp(MIN_OPEN, MAX_OPEN)
}

/// How long after a missed lock or settle anyone can refund the round: max(1h, duration).
pub fn refund_delay(duration: i64) -> i64 {
    HOUR.max(duration)
}

/// Where a round's cap is in `Config::max_move_bps`. None if that kind of token doesn't get this expiry.
pub fn cap_slot(category: Category, duration: i64) -> Option<usize> {
    CAPS.iter().position(|(c, d, _)| *c == category && (*d == duration || EXTRA_DURATION == Some(duration)))
}

/// log2(hi / lo) with 48 fractional bits, for hi >= lo > 0. Squaring a number in [1, 2) doubles its log, so each
/// squaring yields the next bit.
fn log2(hi: u64, lo: u64) -> u128 {
    const ONE: u32 = 63;
    const BITS: u32 = 48;
    let ratio = ((hi as u128) << ONE) / lo as u128;
    let whole = ratio.ilog2() - ONE;
    let mut y = ratio >> whole;
    let mut log = (whole as u128) << BITS;
    for bit in (0..BITS).rev() {
        y = (y * y) >> ONE;
        if y >> (ONE + 1) != 0 {
            y >>= 1;
            log |= 1 << bit;
        }
    }
    log
}

/// How far the price went: min(|ln(end / start)| / ln(cap), 1), scaled by FACTOR_ONE. The base of the logs cancels out.
pub fn move_factor(start: u64, end: u64, max_move_bps: u16) -> Result<u64> {
    require!(start > 0 && end > 0, WigError::InvalidPrice);
    let (hi, lo) = (start.max(end), start.min(end));
    let cap = 10_000 + max_move_bps as u64;
    // Exact at the cap, and also what a cap of zero means.
    if hi as u128 * 10_000 >= lo as u128 * cap as u128 {
        return Ok(FACTOR_ONE);
    }
    let f = log2(hi, lo) * FACTOR_ONE as u128 / log2(cap, 10_000);
    Ok((f as u64).min(FACTOR_ONE))
}

/// What the losing side pays the winners in total.
pub fn pot(losing_at_risk: u64, factor: u64) -> Result<u64> {
    mul_div(losing_at_risk, factor, FACTOR_ONE)
}

/// What one loser pays, rounded up so that the losers together always cover the pot.
pub fn loss(at_risk: u64, factor: u64) -> Result<u64> {
    sub(at_risk, mul_div(at_risk, FACTOR_ONE - factor, FACTOR_ONE)?)
}

/// The part of `winnings` that goes to the boost vault, rounded down in the winner's favour.
pub fn win_fee(winnings: u64, bps: u16) -> Result<u64> {
    mul_div(winnings, bps as u64, 10_000)
}

/// Boost multiplier in percent for a wallet holding `held` of `supply` raw $WIG.
pub fn multiplier(tiers: &[BoostTier; 3], held: u64, supply: u64) -> u8 {
    tiers
        .iter()
        .rev()
        .find(|t| held > 0 && held as u128 * 10_000 >= supply as u128 * t.min_bps as u128)
        .map_or(100, |t| t.multiplier_pct)
}

/// Lamport value of a raw $WIG balance. Saturates, because callers only take a minimum of it.
pub fn wig_value(balance: u64, wig_price: u64, decimals: u8) -> Result<u64> {
    let unit = 10u128
        .checked_pow(decimals as u32)
        .and_then(|u| u.checked_mul(WIG_PRICE_SCALE as u128))
        .ok_or(WigError::MathOverflow)?;
    let v = (balance as u128)
        .checked_mul(wig_price as u128)
        .ok_or(WigError::MathOverflow)?
        / unit;
    Ok(u64::try_from(v).unwrap_or(u64::MAX))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn open_windows() {
        assert_eq!(open_window(15), MIN_OPEN);
        assert_eq!(open_window(15 * MINUTE), 225);
        assert_eq!(open_window(HOUR), 15 * MINUTE);
        assert_eq!(open_window(4 * HOUR), HOUR);
        assert_eq!(open_window(DAY), HOUR);
        assert_eq!(open_window(7 * DAY), HOUR);
    }

    #[test]
    fn multipliers() {
        let supply = 1_000_000_000;
        for (held, want) in [
            (0, 100), (99_999, 100), (100_000, 125), (999_999, 125), (1_000_000, 150), (4_999_999, 150),
            (5_000_000, 200), (supply, 200),
        ] {
            assert_eq!(multiplier(&DEFAULT_BOOST_TIERS, held, supply), want, "{held}");
        }
        assert_eq!(multiplier(&DEFAULT_BOOST_TIERS, u64::MAX, u64::MAX), 200);
        assert_eq!(multiplier(&DEFAULT_BOOST_TIERS, 0, 0), 100);
    }

    /// Against the formula in floating point, from moves of 0.0001% to beyond the cap, at tiny and large prices.
    #[test]
    fn move_factors() {
        for (_, _, bps) in CAPS {
            let cap = (bps as f64 / 10_000.0).ln_1p();
            for start in [50_000_000u64, 123_456_789_012, 4_000_000_000_000_000] {
                for i in 0..400 {
                    let change = 1e-6 * 1.045f64.powi(i);
                    let up = start + (start as f64 * change) as u64;
                    let down = (start as f64 / (1.0 + change)) as u64;
                    for end in [up, down] {
                        if end == start {
                            continue;
                        }
                        let (hi, lo) = (start.max(end), start.min(end));
                        let want = (((hi - lo) as f64 / lo as f64).ln_1p() / cap).min(1.0);
                        let got = move_factor(start, end, bps).unwrap() as f64 / FACTOR_ONE as f64;
                        assert!((got / want - 1.0).abs() < 1e-6, "{start} -> {end} at {bps}: {got}, not {want}");
                    }
                }
            }
        }
    }

    #[test]
    fn move_factor_limits() {
        for (_, _, bps) in CAPS {
            let end = 1_000_000 + 100 * bps as u64;
            assert_eq!(move_factor(1_000_000, end, bps).unwrap(), FACTOR_ONE);
            // The same move back down counts the same.
            assert_eq!(move_factor(end, 1_000_000, bps).unwrap(), FACTOR_ONE);
            assert!(move_factor(1_000_000, end - 1, bps).unwrap() < FACTOR_ONE);
        }
        assert_eq!(move_factor(5, 5, 100).unwrap(), 0);
        assert_eq!(move_factor(1, u64::MAX, u16::MAX).unwrap(), FACTOR_ONE);
        assert_eq!(move_factor(u64::MAX, u64::MAX - 1, 1).unwrap(), 0);
        assert!(move_factor(0, 5, 100).is_err());
    }

    #[test]
    fn losers_cover_the_pot() {
        for f in [0, 1, 89_267_338_111, 333_333_333_333, FACTOR_ONE - 1, FACTOR_ONE] {
            let risks = [1u64, 7, 31, 999_999_937, 1_000_000_007];
            let paid: u64 = risks.iter().map(|r| loss(*r, f).unwrap()).sum();
            let pot = pot(risks.iter().sum(), f).unwrap();
            assert!(paid >= pot && paid - pot <= risks.len() as u64);
            assert!(risks.iter().all(|r| loss(*r, f).unwrap() <= *r));
        }
        assert_eq!(loss(5, FACTOR_ONE).unwrap(), 5);
        assert_eq!(loss(5, 0).unwrap(), 0);
    }

    #[test]
    fn refund_delays() {
        assert_eq!(refund_delay(15), HOUR);
        assert_eq!(refund_delay(HOUR), HOUR);
        assert_eq!(refund_delay(7 * DAY), 7 * DAY);
    }

    #[test]
    fn mul_div_extremes() {
        assert_eq!(mul_div(u64::MAX, u64::MAX, u64::MAX).unwrap(), u64::MAX);
        assert_eq!(mul_div(10, 1, 3).unwrap(), 3);
        assert!(mul_div(u64::MAX, 2, 1).is_err());
        assert!(mul_div(1, 1, 0).is_err());
    }

    #[test]
    fn win_fees() {
        assert_eq!(win_fee(1_000_000_000, 100).unwrap(), 10_000_000);
        assert_eq!(win_fee(99, 100).unwrap(), 0);
        assert_eq!(win_fee(199, 100).unwrap(), 1);
        assert_eq!(win_fee(1_000, 0).unwrap(), 0);
        assert_eq!(win_fee(u64::MAX, MAX_WIN_FEE_BPS).unwrap(), 553_402_322_211_286_548);
    }

    #[test]
    fn wig_values() {
        // 1,000,000 WIG (6 decimals) at 250 lamports each = 0.25 SOL
        assert_eq!(wig_value(1_000_000_000_000, 250_000_000, 6).unwrap(), 250_000_000);
        assert_eq!(wig_value(0, u64::MAX, 6).unwrap(), 0);
        assert_eq!(wig_value(u64::MAX, u64::MAX, 0).unwrap(), u64::MAX);
    }
}
