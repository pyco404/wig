use crate::{constants::*, error::WigError, state::BoostTier};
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
    require!(d > 0, WigError::MathOverflow);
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

/// What a call pays if it hits, on top of the stake that wasn't at risk: at-risk × multiplier, rounded down.
pub fn payout(at_risk: u64, multiplier_bps: u32) -> Result<u64> {
    mul_div(at_risk, multiplier_bps as u64, MULTIPLIER_ONE as u64)
}

/// `bps` of `amount`, rounded down.
pub fn share(amount: u64, bps: u16) -> Result<u64> {
    mul_div(amount, bps as u64, 10_000)
}

pub fn is_duration(seconds: i64) -> bool {
    DURATIONS.contains(&seconds) || EXTRA_DURATION == Some(seconds)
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

/// Week number since the epoch, for the vault's peak liability record.
pub fn week_of(ts: i64) -> i64 {
    ts.div_euclid(WEEK)
}

#[cfg(test)]
mod tests {
    use super::*;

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

    #[test]
    fn payouts() {
        assert_eq!(payout(1_000_000_000, 15 * MULTIPLIER_ONE).unwrap(), 15_000_000_000);
        assert_eq!(payout(3, 25_000).unwrap(), 7);
        assert_eq!(payout(0, 150_000).unwrap(), 0);
        assert!(payout(u64::MAX, 20_000).is_err());
    }

    #[test]
    fn durations() {
        for h in [1, 2, 4, 6, 12, 24] {
            assert!(is_duration(h * HOUR));
        }
        assert!(!is_duration(3 * HOUR));
        assert!(!is_duration(0));
    }

    #[test]
    fn weeks() {
        assert_eq!(week_of(0), 0);
        assert_eq!(week_of(WEEK - 1), 0);
        assert_eq!(week_of(WEEK), 1);
        assert_eq!(week_of(-1), -1);
    }

    #[test]
    fn mul_div_extremes() {
        assert_eq!(mul_div(u64::MAX, u64::MAX, u64::MAX).unwrap(), u64::MAX);
        assert_eq!(mul_div(10, 1, 3).unwrap(), 3);
        assert_eq!(mul_div_up(10, 1, 3).unwrap(), 4);
        assert!(mul_div(u64::MAX, 2, 1).is_err());
        assert!(mul_div(1, 1, 0).is_err());
        assert!(mul_div_up(1, 1, 0).is_err());
    }

    #[test]
    fn wig_values() {
        // 1,000,000 WIG (6 decimals) at 250 lamports each = 0.25 SOL
        assert_eq!(wig_value(1_000_000_000_000, 250_000_000, 6).unwrap(), 250_000_000);
        assert_eq!(wig_value(0, u64::MAX, 6).unwrap(), 0);
        assert_eq!(wig_value(u64::MAX, u64::MAX, 0).unwrap(), u64::MAX);
    }
}
