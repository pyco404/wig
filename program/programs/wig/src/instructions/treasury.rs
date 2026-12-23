// The admin's treasury moves: SOL into and out of the vault, $WIG into and out of the boost pot. Each needs the admin's
// signature and emits a TreasuryMoved event, the public record of every movement. Withdrawals are allowed at any time,
// with no timelock, but only up to the free balance: what's left must still cover every open call (the vault) and
// every unclaimed boost already promised to winners (the pot).
use super::call::pay_from;
use crate::{constants::*, error::WigError, events::*, math::*, state::*};
use anchor_lang::{prelude::*, system_program};
use anchor_spl::token_interface::{transfer_checked, Mint, TokenAccount, TokenInterface, TransferChecked};

impl House {
    /// What the admin may take out: the capital less what every open call would pay if it hit.
    pub fn free(&self, info: &AccountInfo) -> Result<u64> {
        Ok(self.capital(info)?.saturating_sub(self.open_liability))
    }
}

/// The $WIG in the pot that no funded epoch has promised to winners.
fn boost_free(boost_wig: &InterfaceAccount<TokenAccount>, vault: &BoostVault) -> u64 {
    boost_wig.amount.saturating_sub(vault.reserved)
}

#[derive(Accounts)]
pub struct Deposit<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ WigError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [HOUSE_SEED], bump = house.bump)]
    pub house: Account<'info, House>,
    pub system_program: Program<'info, System>,
}

/// Fund vault: SOL from the admin's wallet into the vault's capital.
pub fn deposit(ctx: Context<Deposit>, amount: u64) -> Result<()> {
    require!(amount > 0, WigError::ZeroAmount);
    system_program::transfer(
        CpiContext::new(
            ctx.accounts.system_program.to_account_info(),
            system_program::Transfer { from: ctx.accounts.admin.to_account_info(), to: ctx.accounts.house.to_account_info() },
        ),
        amount,
    )?;
    let info = ctx.accounts.house.to_account_info();
    let house = &mut ctx.accounts.house;
    house.deposited = add(house.deposited, amount)?;
    emit!(TreasuryMoved {
        action: TreasuryAction::FundVault,
        admin: ctx.accounts.admin.key(),
        counterparty: ctx.accounts.admin.key(),
        amount,
        balance: house.capital(&info)?,
        free: house.free(&info)?,
        ts: Clock::get()?.unix_timestamp,
    });
    Ok(())
}

#[derive(Accounts)]
pub struct Withdraw<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ WigError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [HOUSE_SEED], bump = house.bump)]
    pub house: Account<'info, House>,
    /// CHECK: any address the admin chooses; it only receives SOL.
    #[account(mut)]
    pub destination: UncheckedAccount<'info>,
}

/// Withdraw from vault: SOL to any address, up to the free balance.
pub fn withdraw(ctx: Context<Withdraw>, amount: u64) -> Result<()> {
    require!(amount > 0, WigError::ZeroAmount);
    let info = ctx.accounts.house.to_account_info();
    let house = &mut ctx.accounts.house;
    require!(amount <= house.free(&info)?, WigError::WouldUnderfund);
    house.withdrawn = add(house.withdrawn, amount)?;
    pay_from(&info, &ctx.accounts.destination.to_account_info(), amount)?;
    emit!(TreasuryMoved {
        action: TreasuryAction::WithdrawVault,
        admin: ctx.accounts.admin.key(),
        counterparty: ctx.accounts.destination.key(),
        amount,
        balance: house.capital(&info)?,
        free: house.free(&info)?,
        ts: Clock::get()?.unix_timestamp,
    });
    Ok(())
}

#[derive(Accounts)]
pub struct FundBoost<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ WigError::Unauthorized, has_one = wig_mint)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [BOOST_VAULT_SEED], bump = boost_vault.bump)]
    pub boost_vault: Box<Account<'info, BoostVault>>,
    pub wig_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, seeds = [BOOST_WIG_SEED], bump)]
    pub boost_wig: Box<InterfaceAccount<'info, TokenAccount>>,
    /// The admin's own $WIG.
    #[account(mut, token::mint = wig_mint, token::authority = admin, token::token_program = token_program)]
    pub admin_wig: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
}

/// Fund boost: $WIG from the admin's wallet into the boost pot. The next epoch to close is funded from it.
pub fn fund_boost(ctx: Context<FundBoost>, amount: u64) -> Result<()> {
    require!(amount > 0, WigError::ZeroAmount);
    transfer_checked(
        CpiContext::new(
            ctx.accounts.token_program.to_account_info(),
            TransferChecked {
                from: ctx.accounts.admin_wig.to_account_info(),
                mint: ctx.accounts.wig_mint.to_account_info(),
                to: ctx.accounts.boost_wig.to_account_info(),
                authority: ctx.accounts.admin.to_account_info(),
            },
        ),
        amount,
        ctx.accounts.wig_mint.decimals,
    )?;
    ctx.accounts.boost_wig.reload()?;
    emit!(TreasuryMoved {
        action: TreasuryAction::FundBoost,
        admin: ctx.accounts.admin.key(),
        counterparty: ctx.accounts.admin.key(),
        amount,
        balance: ctx.accounts.boost_wig.amount,
        free: boost_free(&ctx.accounts.boost_wig, &ctx.accounts.boost_vault),
        ts: Clock::get()?.unix_timestamp,
    });
    Ok(())
}

#[derive(Accounts)]
pub struct WithdrawBoost<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ WigError::Unauthorized, has_one = wig_mint)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [BOOST_VAULT_SEED], bump = boost_vault.bump)]
    pub boost_vault: Box<Account<'info, BoostVault>>,
    pub wig_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, seeds = [BOOST_WIG_SEED], bump)]
    pub boost_wig: Box<InterfaceAccount<'info, TokenAccount>>,
    /// Any $WIG account: the admin picks whose.
    #[account(mut, token::mint = wig_mint, token::token_program = token_program)]
    pub destination: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
}

/// Withdraw from boost: $WIG to any address, up to what no funded epoch has promised to winners.
pub fn withdraw_boost(ctx: Context<WithdrawBoost>, amount: u64) -> Result<()> {
    require!(amount > 0, WigError::ZeroAmount);
    require!(amount <= boost_free(&ctx.accounts.boost_wig, &ctx.accounts.boost_vault), WigError::BoostPromised);
    let signer: &[&[&[u8]]] = &[&[CONFIG_SEED, &[ctx.accounts.config.bump]]];
    transfer_checked(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            TransferChecked {
                from: ctx.accounts.boost_wig.to_account_info(),
                mint: ctx.accounts.wig_mint.to_account_info(),
                to: ctx.accounts.destination.to_account_info(),
                authority: ctx.accounts.config.to_account_info(),
            },
            signer,
        ),
        amount,
        ctx.accounts.wig_mint.decimals,
    )?;
    ctx.accounts.boost_wig.reload()?;
    emit!(TreasuryMoved {
        action: TreasuryAction::WithdrawBoost,
        admin: ctx.accounts.admin.key(),
        // The wallet that owns the destination account: the address the admin entered.
        counterparty: ctx.accounts.destination.owner,
        amount,
        balance: ctx.accounts.boost_wig.amount,
        free: boost_free(&ctx.accounts.boost_wig, &ctx.accounts.boost_vault),
        ts: Clock::get()?.unix_timestamp,
    });
    Ok(())
}
