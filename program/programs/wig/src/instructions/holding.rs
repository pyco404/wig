use crate::{constants::*, error::WigError, state::*};
use anchor_lang::prelude::*;

#[derive(Accounts)]
pub struct SetHolding<'info> {
    #[account(mut)]
    pub keeper: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = keeper @ WigError::Unauthorized)]
    pub config: Account<'info, Config>,
    /// CHECK: only names the wallet the holding belongs to.
    pub user: UncheckedAccount<'info>,
    #[account(
        init_if_needed, payer = keeper, space = 8 + Holding::INIT_SPACE,
        seeds = [HOLDING_SEED, user.key().as_ref()], bump
    )]
    pub holding: Account<'info, Holding>,
    pub system_program: Program<'info, System>,
}

/// Posts a wallet's lowest $WIG balance over the last 24 hours, from the keeper's hourly snapshots.
pub fn set_holding(ctx: Context<SetHolding>, amount: u64) -> Result<()> {
    // init_if_needed is safe here: every post replaces the whole amount.
    let holding = &mut ctx.accounts.holding;
    holding.user = ctx.accounts.user.key();
    holding.bump = ctx.bumps.holding;
    holding.amount = amount;
    Ok(())
}

#[derive(Accounts)]
pub struct CloseHolding<'info> {
    #[account(mut)]
    pub keeper: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = keeper @ WigError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(mut, close = keeper, seeds = [HOLDING_SEED, holding.user.as_ref()], bump = holding.bump)]
    pub holding: Account<'info, Holding>,
}

/// Removes the holding of a wallet that no longer has $WIG and returns its rent. The wallet then counts as holding none.
pub fn close_holding(_ctx: Context<CloseHolding>) -> Result<()> {
    Ok(())
}
