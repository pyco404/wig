use crate::{constants::*, error::WigError, math::*, state::*};
use anchor_lang::prelude::*;

impl House {
    /// The vault's own SOL: its balance less rent and the stakes of open calls.
    pub fn capital(&self, info: &AccountInfo) -> Result<u64> {
        let rent = Rent::get()?.minimum_balance(info.data_len());
        Ok(info.lamports().saturating_sub(rent).saturating_sub(self.open_stake))
    }

    /// Records the open liability in this week's peak, clearing the weeks that passed with no calls.
    pub fn note_peak(&mut self, now: i64) {
        let week = week_of(now);
        if week > self.peak_week {
            for w in (self.peak_week + 1).max(week - 4)..=week {
                self.peaks[w.rem_euclid(5) as usize] = 0;
            }
            self.peak_week = week;
        }
        let slot = &mut self.peaks[week.rem_euclid(5) as usize];
        *slot = (*slot).max(self.open_liability);
    }

    /// What the vault keeps before any surplus is shared: `reserve_multiple_pct` of the highest open liability over
    /// the last five weeks, and at least `min_reserve`.
    pub fn reserve_target(&self, now: i64) -> Result<u64> {
        // Weeks older than five have been overwritten, or are about to be.
        let week = week_of(now);
        let peak = (0..5)
            .filter(|i| week - i <= self.peak_week)
            .map(|i| self.peaks[(week - i).rem_euclid(5) as usize])
            .max()
            .unwrap_or(0)
            .max(self.open_liability);
        Ok(mul_div(peak, self.params.reserve_multiple_pct as u64, 100)?.max(self.params.min_reserve))
    }
}

fn check_params(p: &HouseParams) -> Result<()> {
    let ok = p.max_multiplier_bps > MULTIPLIER_ONE
        && p.max_multiplier_bps <= MAX_MULTIPLIER_BPS
        && p.max_payout_bps > 0
        && p.max_payout_bps <= MAX_PAYOUT_BPS
        && p.max_token_open_bps >= p.max_payout_bps
        && p.max_total_open_bps >= p.max_token_open_bps
        && p.max_total_open_bps <= MAX_TOTAL_OPEN_BPS
        && p.max_token_daily_bps > 0
        && p.reserve_multiple_pct >= 100
        && p.surplus_share_bps <= 10_000
        && p.sweep_interval > 0
        && p.min_hit_delay >= 0
        && p.settle_grace >= HOUR;
    require!(ok, WigError::InvalidParams);
    Ok(())
}

#[derive(Accounts)]
pub struct InitHouse<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ WigError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(init, payer = admin, space = 8 + House::INIT_SPACE, seeds = [HOUSE_SEED], bump)]
    pub house: Account<'info, House>,
    pub system_program: Program<'info, System>,
}

pub fn init_house(ctx: Context<InitHouse>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    ctx.accounts.house.set_inner(House {
        bump: ctx.bumps.house,
        params: DEFAULT_HOUSE_PARAMS,
        open_stake: 0,
        open_liability: 0,
        peaks: [0; 5],
        peak_week: week_of(now),
        last_sweep_ts: now,
        calls: 0,
        hits: 0,
        total_kept: 0,
        total_paid: 0,
        total_hit_at_risk: 0,
        total_swept: 0,
        deposited: 0,
        withdrawn: 0,
    });
    Ok(())
}

#[derive(Accounts)]
pub struct UpdateHouse<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ WigError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [HOUSE_SEED], bump = house.bump)]
    pub house: Account<'info, House>,
}

/// New limits apply to calls placed from now on. Open calls keep their terms.
pub fn update_house(ctx: Context<UpdateHouse>, params: HouseParams) -> Result<()> {
    check_params(&params)?;
    ctx.accounts.house.params = params;
    Ok(())
}
