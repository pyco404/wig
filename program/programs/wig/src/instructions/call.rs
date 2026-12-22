use crate::{constants::*, error::WigError, events::*, math::*, state::*};
use anchor_lang::{prelude::*, system_program};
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

#[derive(Accounts)]
pub struct PlaceCall<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub round: Account<'info, Round>,
    #[account(mut, seeds = [VAULT_SEED, round.key().as_ref()], bump = round.vault_bump)]
    pub vault: Account<'info, RoundVault>,
    #[account(
        init, payer = user, space = 8 + Position::INIT_SPACE,
        seeds = [POSITION_SEED, round.key().as_ref(), user.key().as_ref()], bump
    )]
    pub position: Account<'info, Position>,
    /// Leave out to call without boost.
    #[account(mut, seeds = [HOLDING_SEED, user.key().as_ref()], bump = holding.bump)]
    pub holding: Option<Account<'info, Holding>>,
    /// Needed with a holding, to work out its share of all $WIG.
    #[account(address = config.wig_mint)]
    pub wig_mint: Option<InterfaceAccount<'info, Mint>>,
    pub system_program: Program<'info, System>,
}

pub fn place_call(ctx: Context<PlaceCall>, side: Side, stake: u64, risk: u8) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let config = &ctx.accounts.config;
    let user = ctx.accounts.user.key();
    let round_key = ctx.accounts.round.key();

    require!(
        risk >= config.min_risk && risk <= config.max_risk && risk % RISK_STEP == 0,
        WigError::InvalidRisk
    );
    let at_risk = mul_div(stake, risk as u64, 100)?;
    require!(at_risk > 0, WigError::StakeTooSmall);
    // Open calls together never reserve more than the holding is worth.
    let (eligible, multiplier_pct) = match &mut ctx.accounts.holding {
        Some(holding) if holding.amount > 0 => {
            let supply = ctx.accounts.wig_mint.as_ref().ok_or(WigError::MissingMint)?.supply;
            (holding.reserve(config, at_risk)?, multiplier(&config.boost_tiers, holding.amount, supply))
        }
        _ => (0, 100),
    };
    // Counts the whole at-risk, as a win may reserve more once claimed. Rounded up, so that what winners are owed can
    // never add up to more than the total they share.
    let weight = if eligible == 0 { 0 } else { mul_div_up(at_risk, multiplier_pct as u64, 100)? };

    let round: &mut Round = &mut ctx.accounts.round;
    require!(round.status == RoundStatus::Open && now < round.lock_ts, WigError::CallsClosed);
    let (side_stake, side_risk, side_weight, side_count) = match side {
        Side::Up => (&mut round.up_stake, &mut round.up_at_risk, &mut round.up_weight, &mut round.up_count),
        Side::Down => {
            (&mut round.down_stake, &mut round.down_at_risk, &mut round.down_weight, &mut round.down_count)
        }
    };
    *side_stake = add(*side_stake, stake)?;
    *side_risk = add(*side_risk, at_risk)?;
    *side_weight = add(*side_weight, weight)?;
    *side_count = side_count.checked_add(1).ok_or(WigError::MathOverflow)?;
    round.owed = add(round.owed, stake)?;

    ctx.accounts.position.set_inner(Position {
        round: round_key,
        user,
        capacity_released: eligible == 0,
        stake,
        at_risk,
        eligible,
        payout: 0,
        boost_paid: 0,
        boost_epoch: None,
        placed_ts: now,
        side,
        risk,
        claimed: false,
        boost_claimed: false,
        bump: ctx.bumps.position,
        multiplier_pct,
        win: 0,
    });

    system_program::transfer(
        CpiContext::new(
            ctx.accounts.system_program.to_account_info(),
            system_program::Transfer {
                from: ctx.accounts.user.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
            },
        ),
        stake,
    )?;
    emit!(CallPlaced { round: round_key, user, side, stake, at_risk });
    Ok(())
}

#[derive(Accounts)]
pub struct Claim<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut)]
    pub round: Account<'info, Round>,
    #[account(mut, seeds = [VAULT_SEED, round.key().as_ref()], bump = round.vault_bump)]
    pub vault: Account<'info, RoundVault>,
    #[account(mut, has_one = round, has_one = user @ WigError::Unauthorized)]
    pub position: Account<'info, Position>,
    #[account(mut, seeds = [BOOST_VAULT_SEED], bump = boost_vault.bump)]
    pub boost_vault: Account<'info, BoostVault>,
    /// Needed while the position reserves $WIG.
    #[account(mut, seeds = [HOLDING_SEED, user.key().as_ref()], bump = holding.bump)]
    pub holding: Option<Account<'info, Holding>>,
}

pub fn claim(ctx: Context<Claim>) -> Result<()> {
    let round = &mut ctx.accounts.round;
    let position = &mut ctx.accounts.position;
    require!(round.is_final(), WigError::WrongStatus);
    require!(!position.claimed, WigError::AlreadyClaimed);

    let vault = ctx.accounts.vault.to_account_info();
    // The win fee, plus rounding dust: each claim sends on what it left over from its exact share of the pot.
    let mut to_boost = 0;
    let mut fee = 0;
    let payout = match round.winning_side() {
        None => position.stake,
        Some(winner) if winner == position.side => {
            let pot = pot(round.at_risk(winner.other()), round.move_factor()?)?;
            let side = round.at_risk(winner);
            let winnings = mul_div(position.at_risk, pot, side)?;
            let settled = add(round.winners_settled, position.at_risk)?;
            let share = sub(mul_div(settled, pot, side)?, mul_div(round.winners_settled, pot, side)?)?;
            round.winners_settled = settled;
            position.boost_epoch = round.boost_epoch;
            position.win = winnings;
            // Only winnings are charged, never the stake.
            fee = win_fee(winnings, round.win_fee_bps)?;
            to_boost = add(fee, sub(share, winnings)?)?;
            add(position.stake, sub(winnings, fee)?)?
        }
        Some(_) => {
            let factor = round.move_factor()?;
            let loss = loss(position.at_risk, factor)?;
            let settled = add(round.losers_settled, position.at_risk)?;
            let share = sub(pot(settled, factor)?, pot(round.losers_settled, factor)?)?;
            round.losers_settled = settled;
            to_boost = sub(loss, share)?;
            sub(position.stake, loss)?
        }
    };

    position.claimed = true;
    position.payout = payout;
    if !position.capacity_released {
        let holding = ctx.accounts.holding.as_mut().ok_or(WigError::MissingHolding)?;
        holding.release(position)?;
        // A win keeps $WIG worth up to what it won, out of what's free, until its boost is claimed or expires.
        if position.win > 0 {
            position.eligible = holding.reserve(&ctx.accounts.config, position.win)?;
            position.capacity_released = position.eligible == 0;
        } else {
            position.eligible = 0;
        }
    }
    // What a loser pays stays in `owed`: it is paid out as winnings, fees and dust.
    round.owed = sub(round.owed, add(payout, to_boost)?)?;
    pay_from(&vault, &ctx.accounts.user.to_account_info(), payout)?;
    if to_boost > 0 {
        pay_from(&vault, &ctx.accounts.boost_vault.to_account_info(), to_boost)?;
    }
    emit!(Claimed { round: position.round, user: position.user, payout, win_fee: fee });
    Ok(())
}

#[derive(Accounts)]
pub struct ClosePosition<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(mut, close = user, has_one = user @ WigError::Unauthorized)]
    pub position: Account<'info, Position>,
    /// CHECK: may already be closed, which is only possible when it owes nothing.
    #[account(address = position.round)]
    pub round: UncheckedAccount<'info>,
}

/// Returns the position's rent. Closing before claiming boost gives the boost up.
pub fn close_position(ctx: Context<ClosePosition>) -> Result<()> {
    let round_closed = ctx.accounts.round.owner != &crate::ID;
    require!(ctx.accounts.position.claimed || round_closed, WigError::ClaimPayoutFirst);
    require!(ctx.accounts.position.capacity_released, WigError::ReleaseCapacityFirst);
    Ok(())
}
