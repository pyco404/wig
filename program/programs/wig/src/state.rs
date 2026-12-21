use anchor_lang::prelude::*;

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub keeper: Pubkey,
    pub wig_mint: Pubkey,
    /// Lamports per whole $WIG, scaled by WIG_PRICE_SCALE.
    pub wig_price: u64,
    pub wig_price_updated_at: i64,
    pub wig_decimals: u8,
    pub min_risk: u8,
    pub max_risk: u8,
    pub price_source: PriceSource,
    pub bump: u8,
    /// Most boost one wallet can receive per epoch: its value in lamports when claimed.
    pub max_boost_per_epoch: u64,
    /// Taken from winnings and paid to the boost vault. Each round keeps the value it opened with.
    pub win_fee_bps: u16,
    /// Swaps the boost vault's SOL to $WIG each epoch. May sweep that SOL, and nothing else.
    pub distributor: Pubkey,
    pub reserved: [u8; 22],
}

/// Where round prices come from. Add a variant per oracle and handle it in `oracle.rs`.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum PriceSource {
    Keeper,
}

/// Per (mint, duration) counter. Guarantees only one round takes calls at a time.
#[account]
#[derive(InitSpace)]
pub struct Market {
    pub mint: Pubkey,
    pub duration: i64,
    pub next_round_id: u64,
    pub open_round: Option<Pubkey>,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum Side {
    Up,
    Down,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum RoundStatus {
    Open,
    Locked,
    UpWon,
    DownWon,
    /// End price equalled start price: full refund.
    Flat,
    /// One-sided at lock, or the keeper missed its deadline: full refund.
    Cancelled,
}

#[account]
#[derive(InitSpace)]
pub struct Round {
    pub mint: Pubkey,
    /// Kept at a fixed offset so clients can filter on it.
    pub status: RoundStatus,
    pub duration: i64,
    pub id: u64,
    pub rent_payer: Pubkey,
    pub open_ts: i64,
    pub lock_ts: i64,
    pub end_ts: i64,
    pub settled_ts: i64,
    /// USD scaled by PRICE_SCALE. Zero until posted.
    pub start_price: u64,
    pub end_price: u64,
    pub up_stake: u64,
    pub down_stake: u64,
    pub up_at_risk: u64,
    pub down_at_risk: u64,
    pub up_eligible: u64,
    pub down_eligible: u64,
    pub up_count: u32,
    pub down_count: u32,
    /// Lamports of user funds still in the vault.
    pub owed: u64,
    pub winners_claimed: u32,
    /// Sum of winnings so far, before the win fee. Used to work out rounding dust.
    pub winnings_paid: u64,
    /// Boost epoch this round counted toward, once settled.
    pub boost_epoch: Option<u64>,
    pub bump: u8,
    pub vault_bump: u8,
    /// `Config::win_fee_bps` when the round opened, so the terms can't change after people have called.
    /// Last, so rounds from before the fee existed read as zero.
    pub win_fee_bps: u16,
}

impl Round {
    pub fn is_final(&self) -> bool {
        !matches!(self.status, RoundStatus::Open | RoundStatus::Locked)
    }

    pub fn winning_side(&self) -> Option<Side> {
        match self.status {
            RoundStatus::UpWon => Some(Side::Up),
            RoundStatus::DownWon => Some(Side::Down),
            _ => None,
        }
    }

    pub fn at_risk(&self, side: Side) -> u64 {
        match side {
            Side::Up => self.up_at_risk,
            Side::Down => self.down_at_risk,
        }
    }

    pub fn eligible(&self, side: Side) -> u64 {
        match side {
            Side::Up => self.up_eligible,
            Side::Down => self.down_eligible,
        }
    }

    pub fn count(&self, side: Side) -> u32 {
        match side {
            Side::Up => self.up_count,
            Side::Down => self.down_count,
        }
    }
}

impl Side {
    pub fn other(self) -> Side {
        match self {
            Side::Up => Side::Down,
            Side::Down => Side::Up,
        }
    }
}

/// Holds the stakes of one round.
#[account]
#[derive(InitSpace)]
pub struct RoundVault {}

#[account]
#[derive(InitSpace)]
pub struct Position {
    pub round: Pubkey,
    pub user: Pubkey,
    /// True once this position no longer reserves boost capacity. At a fixed offset for filtering.
    pub capacity_released: bool,
    pub stake: u64,
    pub at_risk: u64,
    /// min(at_risk, unused $WIG holding value) when the call was placed.
    pub eligible_at_risk: u64,
    pub payout: u64,
    /// Raw $WIG.
    pub boost_paid: u64,
    /// Set at claim if this position won.
    pub boost_epoch: Option<u64>,
    pub placed_ts: i64,
    pub side: Side,
    pub risk: u8,
    pub claimed: bool,
    pub boost_claimed: bool,
    pub bump: u8,
}

/// What one wallet's $WIG counts for. The $WIG itself never leaves the wallet.
#[account]
#[derive(InitSpace)]
pub struct Holding {
    pub user: Pubkey,
    /// Lowest raw $WIG balance over the last 24 hours, posted by the keeper.
    pub amount: u64,
    /// Lamports of eligible at-risk reserved by open positions.
    pub capacity_used: u64,
    pub bump: u8,
}

/// Boost one wallet has received from one epoch.
#[account]
#[derive(InitSpace)]
pub struct BoostClaim {
    pub user: Pubkey,
    pub epoch: u64,
    /// Lamport value of the boost received, priced at each claim.
    pub claimed: u64,
    pub bump: u8,
}

/// Bookkeeping for the boost pot. The $WIG itself is in the `boost_wig` token account.
/// Win fees and rounding dust from rounds land here as SOL.
#[account]
#[derive(InitSpace)]
pub struct BoostVault {
    pub current_epoch: u64,
    /// Raw $WIG set aside for funded epochs and not yet claimed or expired.
    pub reserved: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct BoostEpoch {
    pub id: u64,
    pub start_ts: i64,
    pub end_ts: i64,
    /// At-risk of every position, winners and losers, in rounds settled this epoch.
    pub total_at_risk: u64,
    /// Upper bound on the eligible at-risk of winners.
    pub winner_eligible: u64,
    /// Raw $WIG, like `reserved` and `claimed`. The at-risk totals above are lamports.
    pub pot: u64,
    /// The part of `pot` winners could claim. The rest never leaves the free balance.
    pub reserved: u64,
    pub claimed: u64,
    pub claim_deadline: i64,
    pub closed: bool,
    pub funded: bool,
    pub expired: bool,
    pub bump: u8,
}
