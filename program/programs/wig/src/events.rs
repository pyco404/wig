use crate::state::{RoundStatus, Side};
use anchor_lang::prelude::*;

#[event]
pub struct RoundCreated { pub round: Pubkey, pub mint: Pubkey, pub duration: i64, pub id: u64 }
#[event]
pub struct CallPlaced { pub round: Pubkey, pub user: Pubkey, pub side: Side, pub stake: u64, pub at_risk: u64 }
#[event]
pub struct RoundLocked { pub round: Pubkey, pub start_price: u64 }
#[event]
pub struct RoundFinal { pub round: Pubkey, pub status: RoundStatus, pub end_price: u64 }
#[event]
pub struct Claimed { pub round: Pubkey, pub user: Pubkey, pub payout: u64 }
/// `pot` is raw $WIG, as is `amount` in BoostClaimed.
#[event]
pub struct EpochFunded { pub epoch: u64, pub pot: u64 }
#[event]
pub struct WigStaked { pub user: Pubkey, pub amount: u64 }
#[event]
pub struct UnstakeRequested { pub user: Pubkey, pub amount: u64, pub unlock_ts: i64 }
#[event]
pub struct WigWithdrawn { pub user: Pubkey, pub amount: u64 }
#[event]
pub struct BoostClaimed { pub epoch: u64, pub user: Pubkey, pub amount: u64 }
