use crate::{constants::*, error::WigError};
use anchor_lang::prelude::*;

/// floor(a * b / d) with a u128 intermediate.
pub fn mul_div(a: u64, b: u64, d: u64) -> Result<u64> {
    let v = (a as u128)
        .checked_mul(b as u128)
        .and_then(|v| v.checked_div(d as u128))
        .ok_or(WigError::MathOverflow)?;
    u64::try_from(v).map_err(|_| WigError::MathOverflow.into())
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

/// Time calls stay open: max(15 min, 25% of duration).
pub fn open_window(duration: i64) -> i64 {
    MIN_OPEN.max(duration / 4)
}

/// How long after a missed lock or settle anyone can refund the round: max(1h, duration).
pub fn refund_delay(duration: i64) -> i64 {
    HOUR.max(duration)
}

pub fn is_allowed_duration(duration: i64) -> bool {
    DURATIONS.contains(&duration) || EXTRA_DURATION == Some(duration)
}

/// The part of `winnings` that goes to the boost vault, rounded down in the winner's favour.
pub fn win_fee(winnings: u64, bps: u16) -> Result<u64> {
    mul_div(winnings, bps as u64, 10_000)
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
        assert_eq!(open_window(HOUR), MIN_OPEN.max(15 * 60));
        assert_eq!(open_window(4 * HOUR), HOUR);
        assert_eq!(open_window(DAY), 6 * HOUR);
        assert_eq!(open_window(30 * DAY), 648_000);
    }

    #[test]
    fn refund_delays() {
        assert_eq!(refund_delay(15), HOUR);
        assert_eq!(refund_delay(HOUR), HOUR);
        assert_eq!(refund_delay(30 * DAY), 30 * DAY);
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
