use crate::state::{CallStatus, Side};
use anchor_lang::prelude::*;

#[event]
pub struct CallPlaced {
    pub call: Pubkey,
    pub user: Pubkey,
    pub mint: Pubkey,
    pub side: Side,
    pub entry_price: u64,
    pub target_price: u64,
    pub deadline_ts: i64,
    pub stake: u64,
    pub at_risk: u64,
    pub multiplier_bps: u32,
    pub nonce: u64,
}
#[event]
pub struct CallSettled { pub call: Pubkey, pub user: Pubkey, pub status: CallStatus, pub paid: u64 }
#[event]
pub struct SurplusSwept { pub amount: u64, pub reserve_target: u64 }
/// `pot` is raw $WIG, as is `amount` in BoostClaimed.
#[event]
pub struct EpochFunded { pub epoch: u64, pub pot: u64 }
#[event]
pub struct BoostClaimed { pub epoch: u64, pub user: Pubkey, pub amount: u64 }
