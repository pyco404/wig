use super::quote::signed_quote;
use crate::{constants::*, error::WigError, events::*, math::*, state::*};
use anchor_lang::{prelude::*, solana_program::sysvar, system_program};
use anchor_spl::token_interface::Mint;

/// Moves lamports out of a program-owned account, never touching its rent.
pub fn pay_from(vault: &AccountInfo, to: &AccountInfo, amount: u64) -> Result<()> {
    let rent = Rent::get()?.minimum_balance(vault.data_len());
    let left = sub(vault.lamports(), amount)?;
    require!(left >= rent, WigError::InsufficientVault);
    vault.sub_lamports(amount)?;
    to.add_lamports(amount)?;
    Ok(())
}

impl Exposure {
    /// What was paid on this token today, starting a new day when the date has changed.
    fn paid_on(&mut self, now: i64) -> u64 {
        let day = now.div_euclid(DAY);
        if day != self.day {
            self.day = day;
            self.paid_today = 0;
        }
        self.paid_today
    }
}

#[derive(Accounts)]
#[instruction(nonce: u64)]
pub struct PlaceCall<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [HOUSE_SEED], bump = house.bump)]
    pub house: Box<Account<'info, House>>,
    /// CHECK: only its address is used, to find the exposure account. Matched to the quote.
    pub mint: UncheckedAccount<'info>,
    #[account(
        init_if_needed, payer = user, space = 8 + Exposure::INIT_SPACE,
        seeds = [EXPOSURE_SEED, mint.key().as_ref()], bump
    )]
    pub exposure: Box<Account<'info, Exposure>>,
    #[account(
        init, payer = user, space = 8 + Call::INIT_SPACE,
        seeds = [CALL_SEED, user.key().as_ref(), &nonce.to_le_bytes()], bump
    )]
    pub call: Box<Account<'info, Call>>,
    /// Leave out to call without boost.
    #[account(mut, seeds = [HOLDING_SEED, user.key().as_ref()], bump = holding.bump)]
    pub holding: Option<Box<Account<'info, Holding>>>,
    /// Needed with a holding, to work out its share of all $WIG.
    #[account(address = config.wig_mint)]
    pub wig_mint: Option<Box<InterfaceAccount<'info, Mint>>>,
    /// CHECK: the instructions sysvar, to read the signed quote.
    #[account(address = sysvar::instructions::ID)]
    pub instructions: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

/// Places a call on the terms of a quote the keeper signed. `nonce` must be the quote's.
pub fn place_call(ctx: Context<PlaceCall>, nonce: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let config = &ctx.accounts.config;
    let user = ctx.accounts.user.key();
    let mint = ctx.accounts.mint.key();
    let q = signed_quote(&ctx.accounts.instructions, &config.keeper)?;

    // The quote is for this wallet, token and call, and still good.
    require!(q.user == user && q.mint == mint && q.nonce == nonce, WigError::BadQuote);
    require!(now <= q.expires_ts && q.expires_ts <= now + MAX_QUOTE_TTL, WigError::QuoteExpired);
    require!(is_duration(q.duration as i64), WigError::InvalidDuration);
    require!(q.entry_price > 0 && q.target_price > 0, WigError::InvalidPrice);
    let right_way = match q.side {
        Side::Up => q.target_price > q.entry_price,
        Side::Down => q.target_price < q.entry_price,
    };
    require!(right_way, WigError::InvalidTarget);
    require!(
        q.risk >= config.min_risk && q.risk <= config.max_risk && q.risk % RISK_STEP == 0,
        WigError::InvalidRisk
    );
    let at_risk = mul_div(q.stake, q.risk as u64, 100)?;
    require!(at_risk > 0, WigError::StakeTooSmall);

    // The vault's limits, against its capital before this call.
    let house_info = ctx.accounts.house.to_account_info();
    let house = &mut ctx.accounts.house;
    let p = house.params;
    require!(!p.paused, WigError::Paused);
    require!(q.multiplier_bps > MULTIPLIER_ONE && q.multiplier_bps <= p.max_multiplier_bps, WigError::MultiplierTooHigh);
    let payout = payout(at_risk, q.multiplier_bps)?;
    let capital = house.capital(&house_info)?;
    let exposure = &mut ctx.accounts.exposure;
    let token_open = add(exposure.open_liability, payout)?;
    require!(payout <= share(capital, p.max_payout_bps)?, WigError::PayoutTooLarge);
    require!(payout <= q.max_payout, WigError::PumpLimit);
    require!(token_open <= share(capital, p.max_token_open_bps)?, WigError::TokenLimit);
    require!(add(exposure.paid_on(now), token_open)? <= share(capital, p.max_token_daily_bps)?, WigError::DailyLimit);
    let total_open = add(house.open_liability, payout)?;
    require!(total_open <= share(capital, p.max_total_open_bps)?, WigError::VaultLimit);

    exposure.mint = mint;
    exposure.bump = ctx.bumps.exposure;
    exposure.open_liability = token_open;
    house.open_liability = total_open;
    house.open_stake = add(house.open_stake, q.stake)?;
    house.note_peak(now);

    // Boost: the payout counts up to the value of the wallet's $WIG that no other call is using.
    let (eligible, multiplier_pct) = match &mut ctx.accounts.holding {
        Some(holding) if holding.amount > 0 => {
            let supply = ctx.accounts.wig_mint.as_ref().ok_or(WigError::MissingMint)?.supply;
            (holding.reserve(config, payout)?, multiplier(&config.boost_tiers, holding.amount, supply))
        }
        _ => (0, 100),
    };

    let deadline_ts = add_ts(now, q.duration as i64)?;
    ctx.accounts.call.set_inner(Call {
        user,
        status: CallStatus::Open,
        capacity_released: eligible == 0,
        mint,
        side: q.side,
        nonce,
        entry_price: q.entry_price,
        target_price: q.target_price,
        placed_ts: now,
        deadline_ts,
        settled_ts: 0,
        hit_ts: 0,
        stake: q.stake,
        at_risk,
        risk: q.risk,
        multiplier_bps: q.multiplier_bps,
        chance_bps: q.chance_bps,
        payout,
        paid: 0,
        eligible,
        multiplier_pct,
        boost_epoch: None,
        boost_claimed: false,
        boost_paid: 0,
        bump: ctx.bumps.call,
    });

    system_program::transfer(
        CpiContext::new(
            ctx.accounts.system_program.to_account_info(),
            system_program::Transfer { from: ctx.accounts.user.to_account_info(), to: house_info },
        ),
        q.stake,
    )?;
    emit!(CallPlaced {
        call: ctx.accounts.call.key(),
        user,
        mint,
        side: q.side,
        entry_price: q.entry_price,
        target_price: q.target_price,
        deadline_ts,
        stake: q.stake,
        at_risk,
        multiplier_bps: q.multiplier_bps,
        nonce,
    });
    Ok(())
}

/// How the keeper found a call ended.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub enum Outcome {
    /// The 5-minute TWAP reached the target at `hit_ts`; or, for Down, the token collapsed and its price data stopped.
    Hit { hit_ts: i64 },
    /// The deadline passed without a hit; or, for Up, the token collapsed.
    Miss,
    /// Price data went missing without a collapse.
    Refund,
    /// The caller traded the token while the call was open.
    Void,
}

#[derive(Accounts)]
pub struct SettleCall<'info> {
    pub keeper: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = keeper @ WigError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [HOUSE_SEED], bump = house.bump)]
    pub house: Box<Account<'info, House>>,
    #[account(mut, seeds = [EXPOSURE_SEED, call.mint.as_ref()], bump = exposure.bump)]
    pub exposure: Box<Account<'info, Exposure>>,
    #[account(mut, has_one = user)]
    pub call: Box<Account<'info, Call>>,
    /// CHECK: the caller, who is paid. Matched by has_one.
    #[account(mut)]
    pub user: UncheckedAccount<'info>,
    #[account(seeds = [BOOST_VAULT_SEED], bump = boost_vault.bump)]
    pub boost_vault: Box<Account<'info, BoostVault>>,
    /// The current boost epoch: a hit counts towards it.
    #[account(
        mut, seeds = [EPOCH_SEED, &boost_vault.current_epoch.to_le_bytes()], bump = epoch.bump,
        constraint = !epoch.closed @ WigError::WrongEpochState
    )]
    pub epoch: Box<Account<'info, BoostEpoch>>,
    /// Needed while the call reserves $WIG.
    #[account(mut, seeds = [HOLDING_SEED, call.user.as_ref()], bump = holding.bump)]
    pub holding: Option<Box<Account<'info, Holding>>>,
}

/// Settles a call and pays the caller in the same step.
pub fn settle_call(ctx: Context<SettleCall>, outcome: Outcome) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let call = &mut ctx.accounts.call;
    require!(call.status == CallStatus::Open, WigError::NotOpen);
    let (status, paid) = match outcome {
        Outcome::Hit { hit_ts } => {
            let earliest = add_ts(call.placed_ts, ctx.accounts.house.params.min_hit_delay)?;
            require!(hit_ts >= earliest && hit_ts <= call.deadline_ts && hit_ts <= now, WigError::TooEarly);
            call.hit_ts = hit_ts;
            (CallStatus::Hit, add(sub(call.stake, call.at_risk)?, call.payout)?)
        }
        Outcome::Miss => {
            require!(now >= call.deadline_ts, WigError::TooEarly);
            (CallStatus::Miss, sub(call.stake, call.at_risk)?)
        }
        Outcome::Refund => (CallStatus::Refunded, call.stake),
        Outcome::Void => (CallStatus::Void, call.stake),
    };
    finish(
        call,
        &mut ctx.accounts.house,
        &mut ctx.accounts.exposure,
        ctx.accounts.holding.as_deref_mut(),
        &ctx.accounts.user,
        status,
        paid,
        now,
    )?;
    if status == CallStatus::Hit {
        // Boost is shared by what calls paid, counted up to the $WIG value each reserved, times its multiplier.
        // Rounded up, so that what winners are owed can never add up to more than the pot.
        let epoch = &mut ctx.accounts.epoch;
        epoch.total_win = add(epoch.total_win, call.payout)?;
        if call.eligible > 0 {
            epoch.total_weight = add(epoch.total_weight, mul_div_up(call.eligible, call.multiplier_pct as u64, 100)?)?;
            call.boost_epoch = Some(epoch.id);
        }
    }
    Ok(())
}

#[derive(Accounts)]
pub struct RefundStaleCall<'info> {
    pub signer: Signer<'info>,
    #[account(mut, seeds = [HOUSE_SEED], bump = house.bump)]
    pub house: Box<Account<'info, House>>,
    #[account(mut, seeds = [EXPOSURE_SEED, call.mint.as_ref()], bump = exposure.bump)]
    pub exposure: Box<Account<'info, Exposure>>,
    #[account(mut, has_one = user)]
    pub call: Box<Account<'info, Call>>,
    /// CHECK: the caller, who is refunded. Matched by has_one.
    #[account(mut)]
    pub user: UncheckedAccount<'info>,
    #[account(mut, seeds = [HOLDING_SEED, call.user.as_ref()], bump = holding.bump)]
    pub holding: Option<Box<Account<'info, Holding>>>,
}

/// If the keeper hasn't settled a call well after its deadline, anyone can refund the caller in full.
pub fn refund_stale_call(ctx: Context<RefundStaleCall>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let call = &mut ctx.accounts.call;
    require!(call.status == CallStatus::Open, WigError::NotOpen);
    require!(now >= add_ts(call.deadline_ts, ctx.accounts.house.params.settle_grace)?, WigError::TooEarly);
    let stake = call.stake;
    finish(
        call,
        &mut ctx.accounts.house,
        &mut ctx.accounts.exposure,
        ctx.accounts.holding.as_deref_mut(),
        &ctx.accounts.user,
        CallStatus::Refunded,
        stake,
        now,
    )
}

/// Closes a call's books, pays the caller, and frees its $WIG unless it hit and has boost to come.
#[allow(clippy::too_many_arguments)]
fn finish<'info>(
    call: &mut Account<'info, Call>,
    house: &mut Account<'info, House>,
    exposure: &mut Account<'info, Exposure>,
    holding: Option<&mut Account<'info, Holding>>,
    user: &AccountInfo<'info>,
    status: CallStatus,
    paid: u64,
    now: i64,
) -> Result<()> {
    call.status = status;
    call.settled_ts = now;
    call.paid = paid;
    exposure.open_liability = sub(exposure.open_liability, call.payout)?;
    house.open_liability = sub(house.open_liability, call.payout)?;
    house.open_stake = sub(house.open_stake, call.stake)?;
    match status {
        CallStatus::Hit => {
            exposure.paid_on(now);
            exposure.paid_today = add(exposure.paid_today, call.payout)?;
            house.calls = add(house.calls, 1)?;
            house.hits = add(house.hits, 1)?;
            house.total_paid = add(house.total_paid, call.payout)?;
            house.total_hit_at_risk = add(house.total_hit_at_risk, call.at_risk)?;
        }
        CallStatus::Miss => {
            house.calls = add(house.calls, 1)?;
            house.total_kept = add(house.total_kept, call.at_risk)?;
        }
        _ => {}
    }
    if status != CallStatus::Hit && !call.capacity_released {
        let holding = holding.ok_or(WigError::MissingHolding)?;
        holding.release(call);
    }
    let info = house.to_account_info();
    pay_from(&info, user, paid)?;
    emit!(CallSettled { call: call.key(), user: call.user, status, paid });
    Ok(())
}

#[derive(Accounts)]
pub struct CloseCall<'info> {
    pub signer: Signer<'info>,
    #[account(mut, close = user, has_one = user)]
    pub call: Account<'info, Call>,
    /// CHECK: gets the call's rent back. Matched by has_one.
    #[account(mut)]
    pub user: UncheckedAccount<'info>,
}

/// Returns a finished call's rent to the caller. Anyone can, once it no longer reserves $WIG; the keeper does.
pub fn close_call(ctx: Context<CloseCall>) -> Result<()> {
    require!(ctx.accounts.call.is_final(), WigError::StillOpen);
    require!(ctx.accounts.call.capacity_released, WigError::ReleaseCapacityFirst);
    Ok(())
}
