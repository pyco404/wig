//! The only place round prices enter the program.
//!
//! The MVP trusts the price posted by the keeper. To move to Pyth, Switchboard or SEDA, add a
//! `PriceSource` variant, read the feed from `feed_accounts` (the instruction's remaining
//! accounts) and ignore `posted`. Nothing in the round logic has to change.
use crate::{error::WigError, state::{Config, PriceSource}};
use anchor_lang::prelude::*;

pub fn resolve_price(config: &Config, posted: u64, _feed_accounts: &[AccountInfo]) -> Result<u64> {
    let price = match config.price_source {
        PriceSource::Keeper => posted,
    };
    require!(price > 0, WigError::InvalidPrice);
    Ok(price)
}
