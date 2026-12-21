use crate::{constants::*, error::WigError, math::*, program::Wig, state::*};
use anchor_lang::prelude::*;
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface};

fn check_risk_limits(min: u8, max: u8) -> Result<()> {
    require!(
        min >= RISK_STEP && min <= max && max <= 100 && min % RISK_STEP == 0 && max % RISK_STEP == 0,
        WigError::InvalidRiskLimits
    );
    Ok(())
}

#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    #[account(init, payer = admin, space = 8 + BoostVault::INIT_SPACE, seeds = [BOOST_VAULT_SEED], bump)]
    pub boost_vault: Account<'info, BoostVault>,
    #[account(
        init, payer = admin, space = 8 + BoostEpoch::INIT_SPACE,
        seeds = [EPOCH_SEED, &0u64.to_le_bytes()], bump
    )]
    pub epoch: Account<'info, BoostEpoch>,
    pub wig_mint: InterfaceAccount<'info, Mint>,
    /// Only the upgrade authority can initialize, so nobody can front-run setup.
    #[account(constraint = program.programdata_address()? == Some(program_data.key()) @ WigError::Unauthorized)]
    pub program: Program<'info, Wig>,
    #[account(constraint = program_data.upgrade_authority_address == Some(admin.key()) @ WigError::Unauthorized)]
    pub program_data: Account<'info, ProgramData>,
    pub system_program: Program<'info, System>,
}

pub fn init_config(ctx: Context<InitConfig>, keeper: Pubkey, min_risk: u8, max_risk: u8) -> Result<()> {
    check_risk_limits(min_risk, max_risk)?;
    let now = Clock::get()?.unix_timestamp;
    ctx.accounts.config.set_inner(Config {
        admin: ctx.accounts.admin.key(),
        keeper,
        wig_mint: ctx.accounts.wig_mint.key(),
        wig_price: 0,
        wig_price_updated_at: 0,
        wig_decimals: ctx.accounts.wig_mint.decimals,
        min_risk,
        max_risk,
        price_source: PriceSource::Keeper,
        bump: ctx.bumps.config,
        max_boost_per_epoch: DEFAULT_MAX_BOOST_PER_EPOCH,
        win_fee_bps: DEFAULT_WIN_FEE_BPS,
        distributor: Pubkey::default(),
        reserved: [0; 22],
    });
    ctx.accounts.boost_vault.set_inner(BoostVault { current_epoch: 0, reserved: 0, bump: ctx.bumps.boost_vault });
    ctx.accounts.epoch.open(0, now, ctx.bumps.epoch)
}

#[derive(Accounts)]
pub struct InitBoost<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(
        mut, seeds = [CONFIG_SEED], bump = config.bump,
        has_one = admin @ WigError::Unauthorized, has_one = wig_mint
    )]
    pub config: Account<'info, Config>,
    pub wig_mint: InterfaceAccount<'info, Mint>,
    #[account(
        init, payer = admin, seeds = [BOOST_WIG_SEED], bump,
        token::mint = wig_mint, token::authority = config, token::token_program = token_program
    )]
    pub boost_wig: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

/// Creates the $WIG boost pot. Separate from init_config so an existing deployment can add it.
pub fn init_boost(ctx: Context<InitBoost>) -> Result<()> {
    let config = &mut ctx.accounts.config;
    if config.max_boost_per_epoch == 0 {
        config.max_boost_per_epoch = DEFAULT_MAX_BOOST_PER_EPOCH;
    }
    Ok(())
}

impl BoostEpoch {
    pub fn open(&mut self, id: u64, start_ts: i64, bump: u8) -> Result<()> {
        self.id = id;
        self.start_ts = start_ts;
        self.end_ts = add_ts(start_ts, EPOCH_LENGTH)?;
        self.bump = bump;
        Ok(())
    }
}

#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ WigError::Unauthorized)]
    pub config: Account<'info, Config>,
}

/// Lets the admin rotate keys or change limits. Risk limits only affect future calls, and the win fee future rounds.
pub fn update_config(
    ctx: Context<UpdateConfig>,
    new_admin: Option<Pubkey>,
    new_keeper: Option<Pubkey>,
    min_risk: Option<u8>,
    max_risk: Option<u8>,
    max_boost_per_epoch: Option<u64>,
    win_fee_bps: Option<u16>,
    distributor: Option<Pubkey>,
) -> Result<()> {
    let c = &mut ctx.accounts.config;
    c.admin = new_admin.unwrap_or(c.admin);
    c.keeper = new_keeper.unwrap_or(c.keeper);
    c.min_risk = min_risk.unwrap_or(c.min_risk);
    c.max_risk = max_risk.unwrap_or(c.max_risk);
    c.max_boost_per_epoch = max_boost_per_epoch.unwrap_or(c.max_boost_per_epoch);
    c.win_fee_bps = win_fee_bps.unwrap_or(c.win_fee_bps);
    c.distributor = distributor.unwrap_or(c.distributor);
    require!(c.win_fee_bps <= MAX_WIN_FEE_BPS, WigError::FeeTooHigh);
    check_risk_limits(c.min_risk, c.max_risk)
}

#[derive(Accounts)]
pub struct SetWigPrice<'info> {
    pub keeper: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = keeper @ WigError::Unauthorized)]
    pub config: Account<'info, Config>,
}

pub fn set_wig_price(ctx: Context<SetWigPrice>, price: u64) -> Result<()> {
    require!(price > 0, WigError::InvalidPrice);
    let c = &mut ctx.accounts.config;
    c.wig_price = price;
    c.wig_price_updated_at = Clock::get()?.unix_timestamp;
    Ok(())
}
