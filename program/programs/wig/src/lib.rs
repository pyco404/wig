use anchor_lang::prelude::*;

pub mod constants;
pub mod error;
pub mod events;
pub mod instructions;
pub mod math;
pub mod oracle;
pub mod state;

use instructions::*;
use state::{BoostTier, Category, Side};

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
        win_fee_bps: Option<u16>,
        distributor: Option<Pubkey>,
        max_move_bps: Option<[u16; 10]>,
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
            win_fee_bps,
            distributor,
            max_move_bps,
            boost_tiers,
            max_boost_ratio_bps,
        )
    }
    pub fn release_capacity(ctx: Context<ReleaseCapacity>) -> Result<()> {
        instructions::release_capacity(ctx)
    }
    pub fn upgrade_config(ctx: Context<UpgradeConfig>) -> Result<()> {
        instructions::upgrade_config(ctx)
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
    pub fn create_round(ctx: Context<CreateRound>, mint: Pubkey, duration: i64, category: Category) -> Result<()> {
        instructions::create_round(ctx, mint, duration, category)
    }
    pub fn place_call(ctx: Context<PlaceCall>, side: Side, stake: u64, risk: u8) -> Result<()> {
        instructions::place_call(ctx, side, stake, risk)
    }
    pub fn lock_round(ctx: Context<LockRound>, start_price: u64) -> Result<()> {
        instructions::lock_round(ctx, start_price)
    }
    pub fn settle_round(ctx: Context<SettleRound>, end_price: u64) -> Result<()> {
        instructions::settle_round(ctx, end_price)
    }
    pub fn cancel_round(ctx: Context<CancelRound>) -> Result<()> {
        instructions::cancel_round(ctx)
    }
    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        instructions::claim(ctx)
    }
    pub fn close_round(ctx: Context<CloseRound>) -> Result<()> {
        instructions::close_round(ctx)
    }
    pub fn close_position(ctx: Context<ClosePosition>) -> Result<()> {
        instructions::close_position(ctx)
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
}
