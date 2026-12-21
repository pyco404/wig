use super::call::pay_from;
use crate::{constants::*, error::WigError, events::*, math::*, state::*};
use anchor_lang::prelude::*;
use anchor_spl::token_interface::{transfer_checked, Mint, TokenAccount, TokenInterface, TransferChecked};

#[derive(Accounts)]
pub struct CloseEpoch<'info> {
    #[account(mut)]
    pub keeper: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = keeper @ WigError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [BOOST_VAULT_SEED], bump = boost_vault.bump)]
    pub boost_vault: Account<'info, BoostVault>,
    #[account(mut, seeds = [EPOCH_SEED, &boost_vault.current_epoch.to_le_bytes()], bump = epoch.bump)]
    pub epoch: Account<'info, BoostEpoch>,
    #[account(
        init, payer = keeper, space = 8 + BoostEpoch::INIT_SPACE,
        seeds = [EPOCH_SEED, &boost_vault.current_epoch.saturating_add(1).to_le_bytes()], bump
    )]
    pub next_epoch: Account<'info, BoostEpoch>,
    pub system_program: Program<'info, System>,
}

pub fn close_epoch(ctx: Context<CloseEpoch>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let epoch = &mut ctx.accounts.epoch;
    require!(now >= epoch.end_ts, WigError::TooEarly);
    epoch.closed = true;

    // Stay on the 24h grid unless a whole epoch was missed.
    let start = if now < add_ts(epoch.end_ts, EPOCH_LENGTH)? { epoch.end_ts } else { now };
    let id = add(epoch.id, 1)?;
    ctx.accounts.next_epoch.open(id, start, ctx.bumps.next_epoch)?;
    ctx.accounts.boost_vault.current_epoch = id;
    Ok(())
}

#[derive(Accounts)]
pub struct FundEpoch<'info> {
    pub keeper: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = keeper @ WigError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [BOOST_VAULT_SEED], bump = boost_vault.bump)]
    pub boost_vault: Account<'info, BoostVault>,
    #[account(mut, seeds = [EPOCH_SEED, &epoch.id.to_le_bytes()], bump = epoch.bump)]
    pub epoch: Account<'info, BoostEpoch>,
    #[account(seeds = [BOOST_WIG_SEED], bump)]
    pub boost_wig: InterfaceAccount<'info, TokenAccount>,
}

/// Gives a closed epoch all the $WIG in the vault that isn't already promised.
pub fn fund_epoch(ctx: Context<FundEpoch>) -> Result<()> {
    let epoch = &mut ctx.accounts.epoch;
    require!(epoch.closed && !epoch.funded, WigError::WrongEpochState);

    let vault = &mut ctx.accounts.boost_vault;
    let pot = ctx.accounts.boost_wig.amount.saturating_sub(vault.reserved);

    epoch.pot = pot;
    // Only what winners could claim is set aside. The losers' share rolls over straight away.
    epoch.reserved =
        if epoch.total_at_risk == 0 { 0 } else { mul_div(pot, epoch.winner_eligible, epoch.total_at_risk)? };
    epoch.funded = true;
    epoch.claim_deadline = add_ts(Clock::get()?.unix_timestamp, BOOST_CLAIM_WINDOW)?;
    vault.reserved = add(vault.reserved, epoch.reserved)?;
    emit!(EpochFunded { epoch: epoch.id, pot });
    Ok(())
}

#[derive(Accounts)]
pub struct ClaimBoost<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = wig_mint)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, has_one = user @ WigError::Unauthorized)]
    pub position: Box<Account<'info, Position>>,
    #[account(mut, seeds = [BOOST_VAULT_SEED], bump = boost_vault.bump)]
    pub boost_vault: Box<Account<'info, BoostVault>>,
    #[account(mut, seeds = [EPOCH_SEED, &epoch.id.to_le_bytes()], bump = epoch.bump)]
    pub epoch: Box<Account<'info, BoostEpoch>>,
    #[account(mut, seeds = [STAKE_SEED, user.key().as_ref()], bump = user_stake.bump)]
    pub user_stake: Box<Account<'info, UserStake>>,
    #[account(
        init_if_needed, payer = user, space = 8 + BoostClaim::INIT_SPACE,
        seeds = [BOOST_CLAIM_SEED, &epoch.id.to_le_bytes(), user.key().as_ref()], bump
    )]
    pub boost_claim: Box<Account<'info, BoostClaim>>,
    pub wig_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, seeds = [BOOST_WIG_SEED], bump)]
    pub boost_wig: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, seeds = [STAKE_VAULT_SEED], bump)]
    pub stake_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

/// Pays boost in $WIG, straight into the user's stake.
pub fn claim_boost(ctx: Context<ClaimBoost>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let config = &ctx.accounts.config;
    let position = &mut ctx.accounts.position;
    let epoch = &mut ctx.accounts.epoch;
    require!(position.claimed, WigError::ClaimPayoutFirst);
    require!(!position.boost_claimed, WigError::AlreadyClaimed);
    require!(position.boost_epoch == Some(epoch.id), WigError::NoBoost);
    require!(epoch.funded, WigError::WrongEpochState);
    require!(now <= epoch.claim_deadline && !epoch.expired, WigError::BoostExpired);

    let staked = ctx.accounts.user_stake.value(config)?;
    let share = mul_div(position.eligible_at_risk.min(staked), epoch.pot, epoch.total_at_risk)?;
    // Failing keeps the claim alive, so the user can stake more $WIG and retry before the deadline.
    require!(share > 0, WigError::NoBoost);

    // init_if_needed is safe here: `claimed` only grows, and the account is never closed.
    let tally = &mut ctx.accounts.boost_claim;
    let room = config.max_boost_per_epoch.saturating_sub(tally.claimed);
    require!(room > 0, WigError::BoostCapReached);
    let share_value = wig_value(share, config.wig_price, config.wig_decimals)?;
    // Anything over the cap stays in the vault and rolls over when the epoch expires.
    let (amount, value) =
        if share_value > room { (mul_div(share, room, share_value)?, room) } else { (share, share_value) };
    require!(amount > 0, WigError::NoBoost);
    tally.user = position.user;
    tally.epoch = epoch.id;
    tally.claimed = add(tally.claimed, value)?;
    tally.bump = ctx.bumps.boost_claim;

    epoch.claimed = add(epoch.claimed, amount)?;
    require!(epoch.claimed <= epoch.reserved, WigError::InsufficientVault);
    let vault = &mut ctx.accounts.boost_vault;
    vault.reserved = sub(vault.reserved, amount)?;
    position.boost_claimed = true;
    position.boost_paid = amount;

    let before = ctx.accounts.stake_vault.amount;
    let signer: &[&[&[u8]]] = &[&[CONFIG_SEED, &[config.bump]]];
    transfer_checked(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            TransferChecked {
                from: ctx.accounts.boost_wig.to_account_info(),
                mint: ctx.accounts.wig_mint.to_account_info(),
                to: ctx.accounts.stake_vault.to_account_info(),
                authority: config.to_account_info(),
            },
            signer,
        ),
        amount,
        ctx.accounts.wig_mint.decimals,
    )?;
    ctx.accounts.stake_vault.reload()?;
    let received = sub(ctx.accounts.stake_vault.amount, before)?;
    let stake = &mut ctx.accounts.user_stake;
    stake.amount = add(stake.amount, received)?;
    emit!(BoostClaimed { epoch: epoch.id, user: position.user, amount });
    Ok(())
}

#[derive(Accounts)]
pub struct SweepBoostSol<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ WigError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [BOOST_VAULT_SEED], bump = boost_vault.bump)]
    pub boost_vault: Account<'info, BoostVault>,
    /// CHECK: chosen by the admin; normally the distribution wallet.
    #[account(mut)]
    pub destination: UncheckedAccount<'info>,
}

/// Rounding dust reaches the boost vault as SOL. This moves it to the distribution wallet to be
/// swapped into $WIG. It can't touch stakes or $WIG: those live in other accounts.
pub fn sweep_boost_sol(ctx: Context<SweepBoostSol>) -> Result<()> {
    let vault = ctx.accounts.boost_vault.to_account_info();
    let spare = vault.lamports().saturating_sub(Rent::get()?.minimum_balance(vault.data_len()));
    require!(spare > 0, WigError::NothingToSweep);
    pay_from(&vault, &ctx.accounts.destination.to_account_info(), spare)
}

#[derive(Accounts)]
pub struct ExpireEpoch<'info> {
    pub signer: Signer<'info>,
    #[account(mut, seeds = [BOOST_VAULT_SEED], bump = boost_vault.bump)]
    pub boost_vault: Account<'info, BoostVault>,
    #[account(mut, seeds = [EPOCH_SEED, &epoch.id.to_le_bytes()], bump = epoch.bump)]
    pub epoch: Account<'info, BoostEpoch>,
}

/// After the claim window, returns unclaimed boost to the free balance. Anyone can call it.
pub fn expire_epoch(ctx: Context<ExpireEpoch>) -> Result<()> {
    let epoch = &mut ctx.accounts.epoch;
    require!(epoch.funded && !epoch.expired, WigError::WrongEpochState);
    require!(Clock::get()?.unix_timestamp > epoch.claim_deadline, WigError::TooEarly);
    epoch.expired = true;
    let vault = &mut ctx.accounts.boost_vault;
    vault.reserved = sub(vault.reserved, sub(epoch.reserved, epoch.claimed)?)?;
    Ok(())
}
