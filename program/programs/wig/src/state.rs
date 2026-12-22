use crate::math::move_factor;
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
    /// The Up move that wins the most, for each kind of token and expiry, in basis points and in the order of `CAPS`.
    /// Each round keeps the value it opened with.
    pub max_move_bps: [u16; 10],
    /// Lowest first. A wallet's multiplier is that of the highest tier it reaches.
    pub boost_tiers: [BoostTier; 3],
    /// Most boost one position can receive: its value when claimed, in basis points of the SOL the position won.
    pub max_boost_ratio_bps: u16,
    pub reserved: [u8; 30],
}

/// Wallets holding at least `min_bps` of all $WIG have their boost weight multiplied by `multiplier_pct` / 100.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub struct BoostTier {
    pub min_bps: u16,
    pub multiplier_pct: u8,
}

/// Decides which expiries a token gets and how far its price has to go for the most. The keeper vouches for it.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum Category {
    New,
    Established,
    Majors,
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
    /// At-risk times boost multiplier, summed over the callers who hold $WIG.
    pub up_weight: u64,
    pub down_weight: u64,
    pub up_count: u32,
    pub down_count: u32,
    /// Lamports of user funds still in the vault.
    pub owed: u64,
    /// From `Config::max_move_bps` when the round opened, so the terms can't change after people have called.
    /// Zero for rounds from before winnings depended on the move. Those are refunded.
    pub max_move_bps: u16,
    pub reserved: [u8; 2],
    /// At-risk of the losers who have claimed. With `winners_settled`, tells how much of the pot is accounted for.
    pub losers_settled: u64,
    /// Boost epoch this round counted toward, once settled.
    pub boost_epoch: Option<u64>,
    pub bump: u8,
    pub vault_bump: u8,
    /// `Config::win_fee_bps` when the round opened.
    pub win_fee_bps: u16,
    /// At-risk of the winners who have claimed. Last, so unsettled rounds from before it existed read as zero.
    pub winners_settled: u64,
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

    pub fn weight(&self, side: Side) -> u64 {
        match side {
            Side::Up => self.up_weight,
            Side::Down => self.down_weight,
        }
    }

    /// How much of the at-risk changes hands. Only meaningful once settled.
    pub fn move_factor(&self) -> Result<u64> {
        move_factor(self.start_price, self.end_price, self.max_move_bps)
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
    /// True once this position no longer reserves any of the wallet's $WIG. At a fixed offset for filtering.
    pub capacity_released: bool,
    pub stake: u64,
    pub at_risk: u64,
    /// Lamports of the wallet's $WIG value this position reserves. Up to its at-risk while the round runs, and up to
    /// its gross win once a win is claimed. Zero means no boost.
    pub eligible: u64,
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
    /// Boost multiplier in percent when the call was placed. A later rise doesn't count.
    pub multiplier_pct: u8,
    /// Lamports won, before the win fee. Set at claim.
    pub win: u64,
}

/// What one wallet's $WIG counts for. The $WIG itself never leaves the wallet.
#[account]
#[derive(InitSpace)]
pub struct Holding {
    pub user: Pubkey,
    /// Lowest raw $WIG balance over the last 24 hours, posted by the keeper.
    pub amount: u64,
    /// Lamports of its value reserved by open calls and by wins whose boost is still to come.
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
    /// What every winner in rounds settled this epoch won, before the win fee. Lamports.
    pub total_win: u64,
    /// The same for winners who hold $WIG, times their boost multipliers. The pot is shared by this.
    pub total_weight: u64,
    /// Raw $WIG, like `reserved` and `claimed`.
    pub pot: u64,
    /// The part of `pot` set aside for winners: all of it, or nothing if no winner holds $WIG.
    pub reserved: u64,
    pub claimed: u64,
    pub claim_deadline: i64,
    pub closed: bool,
    pub funded: bool,
    pub expired: bool,
    pub bump: u8,
}
