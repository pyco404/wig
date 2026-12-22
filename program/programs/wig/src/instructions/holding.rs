use crate::{constants::*, error::WigError, math::*, state::*};
use anchor_lang::prelude::*;

impl Holding {
    /// The 24h minimum balance in lamports at the current price.
    pub fn value(&self, config: &Config) -> Result<u64> {
        wig_value(self.amount, config.wig_price, config.wig_decimals)
    }

    /// Reserves up to `wanted` of the value no other call is using, and returns how much it got.
    pub fn reserve(&mut self, config: &Config, wanted: u64) -> Result<u64> {
        let got = wanted.min(self.value(config)?.saturating_sub(self.capacity_used));
        self.capacity_used = add(self.capacity_used, got)?;
        Ok(got)
    }

    pub fn release(&mut self, call: &mut Call) {
        // Saturating: a holding closed and posted again starts from zero.
        self.capacity_used = self.capacity_used.saturating_sub(call.eligible);
        call.capacity_released = true;
    }
}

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
    // init_if_needed is safe here: capacity reserved by calls is never reset.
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
pub fn close_holding(ctx: Context<CloseHolding>) -> Result<()> {
    require!(ctx.accounts.holding.capacity_used == 0, WigError::HoldingInUse);
    Ok(())
}

#[derive(Accounts)]
pub struct ReleaseCapacity<'info> {
    pub signer: Signer<'info>,
    #[account(mut)]
    pub call: Account<'info, Call>,
    #[account(mut, seeds = [HOLDING_SEED, call.user.as_ref()], bump = holding.bump)]
    pub holding: Account<'info, Holding>,
    /// The epoch the call's hit counts in.
    #[account(seeds = [EPOCH_SEED, &epoch.id.to_le_bytes()], bump = epoch.bump)]
    pub epoch: Option<Account<'info, BoostEpoch>>,
}

/// Frees what a call that hit reserves once its boost can no longer be claimed. Calls that didn't hit free theirs when
/// settled. Anyone can call it; the keeper does, so users don't have to.
pub fn release_capacity(ctx: Context<ReleaseCapacity>) -> Result<()> {
    let call = &mut ctx.accounts.call;
    require!(!call.capacity_released, WigError::AlreadyReleased);
    require!(call.is_final(), WigError::StillOpen);
    if let Some(id) = call.boost_epoch {
        let epoch = ctx.accounts.epoch.as_ref().ok_or(WigError::BoostPending)?;
        require!(epoch.id == id, WigError::WrongEpochState);
        let now = Clock::get()?.unix_timestamp;
        let over = epoch.expired || now > epoch.claim_deadline || epoch.pot == 0 || epoch.total_weight == 0;
        require!(epoch.funded && over, WigError::BoostPending);
    }
    ctx.accounts.holding.release(call);
    Ok(())
}
