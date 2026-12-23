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
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub enum TreasuryAction { FundVault, WithdrawVault, FundBoost, WithdrawBoost }
/// Every admin move of the treasury. The vault's amounts are lamports, the boost pot's raw $WIG. `counterparty` is who
/// paid in (the admin) or who received. `balance` and `free` are after the move: the vault's capital (less rent and open
/// stakes) and what of it is above the open liability; the pot's $WIG and what of it isn't promised to winners.
#[event]
pub struct TreasuryMoved {
    pub action: TreasuryAction,
    pub admin: Pubkey,
    pub counterparty: Pubkey,
    pub amount: u64,
    pub balance: u64,
    pub free: u64,
    pub ts: i64,
}
/// `pot` is raw $WIG, as is `amount` in BoostClaimed.
#[event]
pub struct EpochFunded { pub epoch: u64, pub pot: u64 }
#[event]
pub struct BoostClaimed { pub epoch: u64, pub user: Pubkey, pub amount: u64 }
