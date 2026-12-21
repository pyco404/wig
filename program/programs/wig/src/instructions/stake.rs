use crate::{constants::*, error::WigError, events::*, math::*, state::*};
use anchor_lang::prelude::*;
use anchor_spl::token_interface::{transfer_checked, Mint, TokenAccount, TokenInterface, TransferChecked};

impl UserStake {
    /// Staked $WIG in lamports at the current price. Excludes $WIG in cooldown.
    pub fn value(&self, config: &Config) -> Result<u64> {
        wig_value(self.amount, config.wig_price, config.wig_decimals)
    }

    /// Reserves boost capacity for a new position and returns how much of `at_risk` is eligible.
    /// Open positions together never reserve more than the staked value.
    pub fn reserve(&mut self, config: &Config, at_risk: u64) -> Result<u64> {
        let free = self.value(config)?.saturating_sub(self.capacity_used);
        let eligible = at_risk.min(free);
        self.capacity_used = add(self.capacity_used, eligible)?;
        Ok(eligible)
    }

    pub fn release(&mut self, position: &mut Position) -> Result<()> {
        self.capacity_used = sub(self.capacity_used, position.eligible_at_risk)?;
        position.capacity_released = true;
        Ok(())
    }
}

#[derive(Accounts)]
pub struct InitStaking<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(
        mut, seeds = [CONFIG_SEED], bump = config.bump,
        has_one = admin @ WigError::Unauthorized, has_one = wig_mint
    )]
    pub config: Account<'info, Config>,
    pub wig_mint: InterfaceAccount<'info, Mint>,
    #[account(
        init, payer = admin, seeds = [STAKE_VAULT_SEED], bump,
        token::mint = wig_mint, token::authority = config, token::token_program = token_program
    )]
    pub stake_vault: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init, payer = admin, seeds = [BOOST_WIG_SEED], bump,
        token::mint = wig_mint, token::authority = config, token::token_program = token_program
    )]
    pub boost_wig: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

/// Creates the $WIG stake vault and boost pot. Separate from init_config so an existing deployment can add staking.
pub fn init_staking(ctx: Context<InitStaking>) -> Result<()> {
    let config = &mut ctx.accounts.config;
    if config.max_boost_per_epoch == 0 {
        config.max_boost_per_epoch = DEFAULT_MAX_BOOST_PER_EPOCH;
    }
    Ok(())
}

#[derive(Accounts)]
pub struct StakeWig<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = wig_mint)]
    pub config: Account<'info, Config>,
    #[account(
        init_if_needed, payer = user, space = 8 + UserStake::INIT_SPACE,
        seeds = [STAKE_SEED, user.key().as_ref()], bump
    )]
    pub user_stake: Account<'info, UserStake>,
    pub wig_mint: InterfaceAccount<'info, Mint>,
    #[account(mut, token::mint = wig_mint, token::authority = user, token::token_program = token_program)]
    pub user_wig: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, seeds = [STAKE_VAULT_SEED], bump)]
    pub stake_vault: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

pub fn stake_wig(ctx: Context<StakeWig>, amount: u64) -> Result<()> {
    let before = ctx.accounts.stake_vault.amount;
    transfer_checked(
        CpiContext::new(
            ctx.accounts.token_program.to_account_info(),
            TransferChecked {
                from: ctx.accounts.user_wig.to_account_info(),
                mint: ctx.accounts.wig_mint.to_account_info(),
                to: ctx.accounts.stake_vault.to_account_info(),
                authority: ctx.accounts.user.to_account_info(),
            },
        ),
        amount,
        ctx.accounts.wig_mint.decimals,
    )?;
    // Credit what arrived, in case the mint charges a transfer fee.
    ctx.accounts.stake_vault.reload()?;
    let received = sub(ctx.accounts.stake_vault.amount, before)?;
    require!(received > 0, WigError::NotEnoughStaked);

    // init_if_needed is safe here: existing balances are only added to.
    let stake = &mut ctx.accounts.user_stake;
    stake.user = ctx.accounts.user.key();
    stake.bump = ctx.bumps.user_stake;
    stake.amount = add(stake.amount, received)?;
    emit!(WigStaked { user: stake.user, amount: received });
    Ok(())
}

#[derive(Accounts)]
pub struct RequestUnstake<'info> {
    pub user: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [STAKE_SEED, user.key().as_ref()], bump = user_stake.bump)]
    pub user_stake: Account<'info, UserStake>,
}

/// Starts the cooldown. A second request before withdrawing restarts it for the whole pending amount.
pub fn request_unstake(ctx: Context<RequestUnstake>, amount: u64) -> Result<()> {
    let stake = &mut ctx.accounts.user_stake;
    require!(amount > 0 && amount <= stake.amount, WigError::NotEnoughStaked);
    stake.amount = sub(stake.amount, amount)?;
    // What stays staked must still cover open positions.
    require!(
        stake.capacity_used == 0 || stake.value(&ctx.accounts.config)? >= stake.capacity_used,
        WigError::CapacityInUse
    );
    stake.pending = add(stake.pending, amount)?;
    stake.unlock_ts = add_ts(Clock::get()?.unix_timestamp, UNSTAKE_COOLDOWN)?;
    emit!(UnstakeRequested { user: stake.user, amount, unlock_ts: stake.unlock_ts });
    Ok(())
}

#[derive(Accounts)]
pub struct WithdrawWig<'info> {
    pub user: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = wig_mint)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [STAKE_SEED, user.key().as_ref()], bump = user_stake.bump)]
    pub user_stake: Account<'info, UserStake>,
    pub wig_mint: InterfaceAccount<'info, Mint>,
    #[account(mut, token::mint = wig_mint, token::authority = user, token::token_program = token_program)]
    pub user_wig: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, seeds = [STAKE_VAULT_SEED], bump)]
    pub stake_vault: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
}

pub fn withdraw_wig(ctx: Context<WithdrawWig>) -> Result<()> {
    let stake = &mut ctx.accounts.user_stake;
    let amount = stake.pending;
    require!(amount > 0, WigError::NothingToWithdraw);
    require!(Clock::get()?.unix_timestamp >= stake.unlock_ts, WigError::CooldownActive);
    stake.pending = 0;
    let user = stake.user;

    let signer: &[&[&[u8]]] = &[&[CONFIG_SEED, &[ctx.accounts.config.bump]]];
    transfer_checked(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            TransferChecked {
                from: ctx.accounts.stake_vault.to_account_info(),
                mint: ctx.accounts.wig_mint.to_account_info(),
                to: ctx.accounts.user_wig.to_account_info(),
                authority: ctx.accounts.config.to_account_info(),
            },
            signer,
        ),
        amount,
        ctx.accounts.wig_mint.decimals,
    )?;
    emit!(WigWithdrawn { user, amount });
    Ok(())
}

#[derive(Accounts)]
pub struct ReleaseCapacity<'info> {
    pub signer: Signer<'info>,
    #[account(mut)]
    pub position: Account<'info, Position>,
    /// CHECK: matched to the position. May already be closed, which only happens once it is final.
    #[account(address = position.round)]
    pub round: UncheckedAccount<'info>,
    #[account(mut, seeds = [STAKE_SEED, position.user.as_ref()], bump = user_stake.bump)]
    pub user_stake: Account<'info, UserStake>,
}

/// Frees the capacity of a position whose round is over. Anyone can call it; the keeper does so
/// after every settle or cancel, so users don't have to claim first.
pub fn release_capacity(ctx: Context<ReleaseCapacity>) -> Result<()> {
    let position = &mut ctx.accounts.position;
    require!(!position.capacity_released, WigError::AlreadyReleased);
    if ctx.accounts.round.owner == &crate::ID {
        let round = Round::try_deserialize(&mut &ctx.accounts.round.try_borrow_data()?[..])?;
        require!(round.is_final(), WigError::WrongStatus);
    }
    ctx.accounts.user_stake.release(position)
}
