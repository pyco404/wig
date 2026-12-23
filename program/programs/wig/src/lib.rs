use anchor_lang::prelude::*;

pub mod constants;
pub mod error;
pub mod events;
pub mod instructions;
pub mod math;
pub mod state;

use instructions::*;
use state::{BoostTier, HouseParams};

declare_id!("CiXw9CqqPbbaS5B4ArvhC6yzfHeS4UbsBPvyq1rxPvWN");

#[program]
pub mod wig {
    use super::*;

    pub fn init_config(ctx: Context<InitConfig>, keeper: Pubkey, min_risk: u8, max_risk: u8) -> Result<()> {
        instructions::init_config(ctx, keeper, min_risk, max_risk)
    }
    pub fn update_config(
        ctx: Context<UpdateConfig>,
        new_admin: Option<Pubkey>,
        new_keeper: Option<Pubkey>,
        min_risk: Option<u8>,
        max_risk: Option<u8>,
        max_boost_per_epoch: Option<u64>,
        distributor: Option<Pubkey>,
        boost_tiers: Option<[BoostTier; 3]>,
        max_boost_ratio_bps: Option<u16>,
    ) -> Result<()> {
        instructions::update_config(
            ctx,
            new_admin,
            new_keeper,
            min_risk,
            max_risk,
            max_boost_per_epoch,
            distributor,
            boost_tiers,
            max_boost_ratio_bps,
        )
    }
    pub fn init_house(ctx: Context<InitHouse>) -> Result<()> {
        instructions::init_house(ctx)
    }
    pub fn update_house(ctx: Context<UpdateHouse>, params: HouseParams) -> Result<()> {
        instructions::update_house(ctx, params)
    }
    /// Fund vault. Admin only.
    pub fn deposit(ctx: Context<Deposit>, amount: u64) -> Result<()> {
        instructions::deposit(ctx, amount)
    }
    /// Withdraw from vault, up to the free balance. Admin only.
    pub fn withdraw(ctx: Context<Withdraw>, amount: u64) -> Result<()> {
        instructions::withdraw(ctx, amount)
    }
    /// Fund boost with $WIG. Admin only.
    pub fn fund_boost(ctx: Context<FundBoost>, amount: u64) -> Result<()> {
        instructions::fund_boost(ctx, amount)
    }
    /// Withdraw $WIG from boost, up to what isn't promised to winners. Admin only.
    pub fn withdraw_boost(ctx: Context<WithdrawBoost>, amount: u64) -> Result<()> {
        instructions::withdraw_boost(ctx, amount)
    }
    pub fn place_call(ctx: Context<PlaceCall>, nonce: u64) -> Result<()> {
        instructions::place_call(ctx, nonce)
    }
    pub fn settle_call(ctx: Context<SettleCall>, outcome: Outcome) -> Result<()> {
        instructions::settle_call(ctx, outcome)
    }
    pub fn refund_stale_call(ctx: Context<RefundStaleCall>) -> Result<()> {
        instructions::refund_stale_call(ctx)
    }
    pub fn close_call(ctx: Context<CloseCall>) -> Result<()> {
        instructions::close_call(ctx)
    }
    pub fn release_capacity(ctx: Context<ReleaseCapacity>) -> Result<()> {
        instructions::release_capacity(ctx)
    }
    pub fn init_boost(ctx: Context<InitBoost>) -> Result<()> {
        instructions::init_boost(ctx)
    }
    pub fn set_holding(ctx: Context<SetHolding>, amount: u64) -> Result<()> {
        instructions::set_holding(ctx, amount)
    }
    pub fn close_holding(ctx: Context<CloseHolding>) -> Result<()> {
        instructions::close_holding(ctx)
    }
    pub fn set_wig_price(ctx: Context<SetWigPrice>, price: u64) -> Result<()> {
        instructions::set_wig_price(ctx, price)
    }
    pub fn close_epoch(ctx: Context<CloseEpoch>) -> Result<()> {
        instructions::close_epoch(ctx)
    }
    pub fn fund_epoch(ctx: Context<FundEpoch>) -> Result<()> {
        instructions::fund_epoch(ctx)
    }
    pub fn claim_boost(ctx: Context<ClaimBoost>) -> Result<()> {
        instructions::claim_boost(ctx)
    }
    pub fn sweep_boost_sol(ctx: Context<SweepBoostSol>) -> Result<()> {
        instructions::sweep_boost_sol(ctx)
    }
    pub fn expire_epoch(ctx: Context<ExpireEpoch>) -> Result<()> {
        instructions::expire_epoch(ctx)
    }
    pub fn close_legacy(ctx: Context<CloseLegacy>) -> Result<()> {
        instructions::close_legacy(ctx)
    }
}
