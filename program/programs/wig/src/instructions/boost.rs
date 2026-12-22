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
    // With nobody to share it, the pot rolls over straight away. Otherwise what's left does once the epoch expires.
    epoch.reserved = if epoch.total_weight == 0 { 0 } else { pot };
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
    #[account(mut, seeds = [HOLDING_SEED, user.key().as_ref()], bump = holding.bump)]
    pub holding: Box<Account<'info, Holding>>,
    #[account(
        init_if_needed, payer = user, space = 8 + BoostClaim::INIT_SPACE,
        seeds = [BOOST_CLAIM_SEED, &epoch.id.to_le_bytes(), user.key().as_ref()], bump
    )]
    pub boost_claim: Box<Account<'info, BoostClaim>>,
    pub wig_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, seeds = [BOOST_WIG_SEED], bump)]
    pub boost_wig: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, token::mint = wig_mint, token::authority = user, token::token_program = token_program)]
    pub user_wig: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

/// Pays boost in $WIG to the user's wallet: the pot, shared by min(SOL won, value of $WIG it reserved) times multiplier.
/// The reservation counts up to what the 24h minimum is worth now, and the multiplier is the lower of then and now.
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

    let holding = &ctx.accounts.holding;
    // Failing keeps the claim alive, so the user can hold $WIG for another 24 hours and retry before the deadline.
    require!(!position.capacity_released && holding.amount > 0 && epoch.total_weight > 0, WigError::NoBoost);
    let eligible_win = position.eligible.min(position.win).min(holding.value(config)?);
    let pct = position.multiplier_pct.min(multiplier(&config.boost_tiers, holding.amount, ctx.accounts.wig_mint.supply));
    let weight = mul_div(eligible_win, pct as u64, 100)?;
    let share = mul_div(weight, epoch.pot, epoch.total_weight)?;
    require!(share > 0, WigError::NoBoost);

    // init_if_needed is safe here: `claimed` only grows, and the account is never closed.
    let tally = &mut ctx.accounts.boost_claim;
    let room = config.max_boost_per_epoch.saturating_sub(tally.claimed);
    require!(room > 0, WigError::BoostCapReached);
    let share_value = wig_value(share, config.wig_price, config.wig_decimals)?;
    let limit = room.min(mul_div(position.win, config.max_boost_ratio_bps as u64, 10_000)?);
    let (amount, value) =
        if share_value > limit { (mul_div(share, limit, share_value)?, limit) } else { (share, share_value) };
    require!(amount > 0, WigError::NoBoost);
    tally.user = position.user;
    tally.epoch = epoch.id;
    tally.claimed = add(tally.claimed, value)?;
    tally.bump = ctx.bumps.boost_claim;

    // A position claims once, so nobody can claim what's over the limits. It's free for the next pot right away.
    epoch.reserved = sub(epoch.reserved, share - amount)?;
    epoch.claimed = add(epoch.claimed, amount)?;
    require!(epoch.claimed <= epoch.reserved, WigError::InsufficientVault);
    let vault = &mut ctx.accounts.boost_vault;
    vault.reserved = sub(vault.reserved, share)?;
    position.boost_claimed = true;
    position.boost_paid = amount;
    ctx.accounts.holding.release(position)?;

    let signer: &[&[&[u8]]] = &[&[CONFIG_SEED, &[config.bump]]];
    transfer_checked(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            TransferChecked {
                from: ctx.accounts.boost_wig.to_account_info(),
                mint: ctx.accounts.wig_mint.to_account_info(),
                to: ctx.accounts.user_wig.to_account_info(),
                authority: config.to_account_info(),
            },
            signer,
        ),
        amount,
        ctx.accounts.wig_mint.decimals,
    )?;
    emit!(BoostClaimed { epoch: epoch.id, user: position.user, amount });
    Ok(())
}

#[derive(Accounts)]
pub struct SweepBoostSol<'info> {
    /// The distribution wallet, or the admin.
    pub signer: Signer<'info>,
    #[account(
        seeds = [CONFIG_SEED], bump = config.bump,
        constraint = [config.admin, config.distributor].contains(signer.key) @ WigError::Unauthorized
    )]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [BOOST_VAULT_SEED], bump = boost_vault.bump)]
    pub boost_vault: Account<'info, BoostVault>,
    /// CHECK: chosen by the signer; normally the distribution wallet.
    #[account(mut)]
    pub destination: UncheckedAccount<'info>,
}

/// Win fees and rounding dust reach the boost vault as SOL. This moves it to the distribution wallet to be
/// swapped into $WIG. It can't touch the $WIG pot, which lives in another account.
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
