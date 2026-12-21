use crate::{constants::*, error::WigError, events::*, math::*, oracle::resolve_price, state::*};
use anchor_lang::prelude::*;

#[derive(Accounts)]
#[instruction(mint: Pubkey, duration: i64)]
pub struct CreateRound<'info> {
    /// Approves the token, and pays for the market account, which is never closed.
    #[account(mut)]
    pub keeper: Signer<'info>,
    /// Pays the round's rent and gets it back when the round closes. The keeper, or the first caller.
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = keeper @ WigError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
    #[account(
        init_if_needed, payer = keeper, space = 8 + Market::INIT_SPACE,
        seeds = [MARKET_SEED, mint.as_ref(), &duration.to_le_bytes()], bump
    )]
    pub market: Box<Account<'info, Market>>,
    #[account(
        init, payer = payer, space = 8 + Round::INIT_SPACE,
        seeds = [ROUND_SEED, mint.as_ref(), &duration.to_le_bytes(), &market.next_round_id.to_le_bytes()], bump
    )]
    pub round: Box<Account<'info, Round>>,
    #[account(
        init, payer = payer, space = 8 + RoundVault::INIT_SPACE,
        seeds = [VAULT_SEED, round.key().as_ref()], bump
    )]
    pub vault: Account<'info, RoundVault>,
    pub system_program: Program<'info, System>,
}

pub fn create_round(ctx: Context<CreateRound>, mint: Pubkey, duration: i64, category: Category) -> Result<()> {
    let slot = cap_slot(category, duration).ok_or(WigError::InvalidDuration)?;
    let max_move_bps = ctx.accounts.config.max_move_bps[slot];
    // Zero until the admin sets the caps, after an upgrade from a version without them.
    require!(max_move_bps > 0, WigError::InvalidCap);
    let now = Clock::get()?.unix_timestamp;
    let round_key = ctx.accounts.round.key();

    // init_if_needed is safe here: the counter only ever moves forward.
    let market = &mut ctx.accounts.market;
    require!(market.open_round.is_none(), WigError::RoundAlreadyOpen);
    market.mint = mint;
    market.duration = duration;
    market.bump = ctx.bumps.market;
    let id = market.next_round_id;
    market.next_round_id = add(id, 1)?;
    market.open_round = Some(round_key);

    let lock_ts = add_ts(now, open_window(duration))?;
    ctx.accounts.round.set_inner(Round {
        mint,
        duration,
        id,
        rent_payer: ctx.accounts.payer.key(),
        open_ts: now,
        lock_ts,
        end_ts: add_ts(lock_ts, duration)?,
        settled_ts: 0,
        start_price: 0,
        end_price: 0,
        up_stake: 0,
        down_stake: 0,
        up_at_risk: 0,
        down_at_risk: 0,
        up_weight: 0,
        down_weight: 0,
        up_count: 0,
        down_count: 0,
        owed: 0,
        max_move_bps,
        reserved: [0; 2],
        losers_settled: 0,
        boost_epoch: None,
        status: RoundStatus::Open,
        bump: ctx.bumps.round,
        vault_bump: ctx.bumps.vault,
        win_fee_bps: ctx.accounts.config.win_fee_bps,
        winners_settled: 0,
    });
    emit!(RoundCreated { round: round_key, mint, duration, id });
    Ok(())
}

#[derive(Accounts)]
pub struct LockRound<'info> {
    pub keeper: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = keeper @ WigError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(
        mut, seeds = [MARKET_SEED, round.mint.as_ref(), &round.duration.to_le_bytes()], bump = market.bump
    )]
    pub market: Account<'info, Market>,
    #[account(mut)]
    pub round: Account<'info, Round>,
}

pub fn lock_round(ctx: Context<LockRound>, start_price: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let price = resolve_price(&ctx.accounts.config, start_price, ctx.remaining_accounts)?;
    let round = &mut ctx.accounts.round;
    require!(round.status == RoundStatus::Open, WigError::WrongStatus);
    require!(now >= round.lock_ts, WigError::TooEarly);
    require!(now < round.end_ts, WigError::TooLate);
    require!(round.up_at_risk > 0 && round.down_at_risk > 0, WigError::OneSided);
    require!(round.max_move_bps > 0, WigError::InvalidCap);

    round.start_price = price;
    round.status = RoundStatus::Locked;
    ctx.accounts.market.open_round = None;
    emit!(RoundLocked { round: round.key(), start_price: price });
    Ok(())
}

#[derive(Accounts)]
pub struct SettleRound<'info> {
    pub keeper: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = keeper @ WigError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub round: Account<'info, Round>,
    #[account(seeds = [BOOST_VAULT_SEED], bump = boost_vault.bump)]
    pub boost_vault: Account<'info, BoostVault>,
    #[account(
        mut, seeds = [EPOCH_SEED, &boost_vault.current_epoch.to_le_bytes()], bump = epoch.bump,
        constraint = !epoch.closed @ WigError::WrongEpochState
    )]
    pub epoch: Account<'info, BoostEpoch>,
}

pub fn settle_round(ctx: Context<SettleRound>, end_price: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let price = resolve_price(&ctx.accounts.config, end_price, ctx.remaining_accounts)?;
    let round = &mut ctx.accounts.round;
    require!(round.status == RoundStatus::Locked, WigError::WrongStatus);
    require!(now >= round.end_ts, WigError::TooEarly);

    round.end_price = price;
    round.settled_ts = now;
    round.status = match price.cmp(&round.start_price) {
        std::cmp::Ordering::Greater => RoundStatus::UpWon,
        std::cmp::Ordering::Less => RoundStatus::DownWon,
        std::cmp::Ordering::Equal => RoundStatus::Flat,
    };

    if let Some(winner) = round.winning_side() {
        let epoch = &mut ctx.accounts.epoch;
        // All winners win the same per lamport at risk, so the side's totals stand for every one of them.
        let won = pot(round.at_risk(winner.other()), round.move_factor()?)?;
        epoch.total_win = add(epoch.total_win, won)?;
        epoch.total_weight =
            add(epoch.total_weight, mul_div(won, round.weight(winner), round.at_risk(winner))?)?;
        round.boost_epoch = Some(epoch.id);
    }
    emit!(RoundFinal { round: round.key(), status: round.status, end_price: price });
    Ok(())
}

#[derive(Accounts)]
pub struct CancelRound<'info> {
    pub signer: Signer<'info>,
    #[account(
        mut, seeds = [MARKET_SEED, round.mint.as_ref(), &round.duration.to_le_bytes()], bump = market.bump
    )]
    pub market: Account<'info, Market>,
    #[account(mut)]
    pub round: Account<'info, Round>,
}

/// Anyone can call this; the conditions are all on-chain facts.
pub fn cancel_round(ctx: Context<CancelRound>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let round = &mut ctx.accounts.round;
    // Opened before winnings depended on the move, so it can't be settled. Everyone is refunded, at any time.
    let outdated = round.max_move_bps == 0;
    let allowed = match round.status {
        RoundStatus::Open => {
            let one_sided = round.up_at_risk == 0 || round.down_at_risk == 0;
            outdated || now >= round.lock_ts && (one_sided || now >= add_ts(round.lock_ts, refund_delay(round.duration))?)
        }
        RoundStatus::Locked => outdated || now >= add_ts(round.end_ts, refund_delay(round.duration))?,
        _ => false,
    };
    require!(allowed, WigError::NotCancellable);

    if round.status == RoundStatus::Open {
        ctx.accounts.market.open_round = None;
    }
    round.status = RoundStatus::Cancelled;
    round.settled_ts = now;
    emit!(RoundFinal { round: round.key(), status: round.status, end_price: 0 });
    Ok(())
}

#[derive(Accounts)]
pub struct CloseRound<'info> {
    pub keeper: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = keeper @ WigError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(mut, close = rent_payer, has_one = rent_payer)]
    pub round: Account<'info, Round>,
    #[account(mut, close = rent_payer, seeds = [VAULT_SEED, round.key().as_ref()], bump = round.vault_bump)]
    pub vault: Account<'info, RoundVault>,
    /// CHECK: receives the rent it paid; matched by has_one.
    #[account(mut)]
    pub rent_payer: UncheckedAccount<'info>,
}

/// Returns account rent once nobody is owed anything.
pub fn close_round(ctx: Context<CloseRound>) -> Result<()> {
    require!(ctx.accounts.round.is_final(), WigError::WrongStatus);
    require!(ctx.accounts.round.owed == 0, WigError::PayoutsOutstanding);
    Ok(())
}
