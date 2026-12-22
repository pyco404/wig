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
    /// Risk limits for calls, in percent of the stake.
    pub min_risk: u8,
    pub max_risk: u8,
    /// Unused since calls replaced rounds. Kept so the account keeps its layout.
    pub unused_price_source: u8,
    pub bump: u8,
    /// Most boost one wallet can receive per epoch: its value in lamports when claimed.
    pub max_boost_per_epoch: u64,
    /// Unused since calls replaced rounds.
    pub unused_win_fee_bps: u16,
    /// Swaps the boost vault's SOL to $WIG. May sweep that SOL, and nothing else.
    pub distributor: Pubkey,
    /// Unused since calls replaced rounds.
    pub unused_move_caps: [u16; 10],
    /// Lowest first. A wallet's multiplier is that of the highest tier it reaches.
    pub boost_tiers: [BoostTier; 3],
    /// Most boost one call can receive: its value when claimed, in basis points of the call's payout.
    pub max_boost_ratio_bps: u16,
    pub reserved: [u8; 30],
}

/// Wallets holding at least `min_bps` of all $WIG have their boost weight multiplied by `multiplier_pct` / 100.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub struct BoostTier {
    pub min_bps: u16,
    pub multiplier_pct: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum Side {
    Up,
    Down,
}

/// The protocol's side of every call. Its SOL is this account's own balance: stakes of open calls, plus the vault's
/// capital, plus rent.
#[account]
#[derive(InitSpace)]
pub struct House {
    pub bump: u8,
    pub params: HouseParams,
    /// Stakes of open calls. Not the vault's: each is paid back in part or in full.
    pub open_stake: u64,
    /// What open calls would pay if they all hit: the sum of at-risk × multiplier.
    pub open_liability: u64,
    /// Highest open liability in each of the last five weeks, by week number modulo 5.
    pub peaks: [u64; 5],
    /// The week the newest entry in `peaks` belongs to.
    pub peak_week: i64,
    pub last_sweep_ts: i64,
    /// All-time, over settled calls.
    pub calls: u64,
    pub hits: u64,
    /// At-risk kept from calls that missed.
    pub total_kept: u64,
    /// Payouts to calls that hit, and the at-risk of those calls, which was part of them.
    pub total_paid: u64,
    pub total_hit_at_risk: u64,
    /// Sent to the boost vault as the surplus share.
    pub total_swept: u64,
    pub deposited: u64,
    pub withdrawn: u64,
}

/// Limits are in basis points of the vault's capital: its balance less rent and the stakes of open calls.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub struct HouseParams {
    /// 10_000 is 1x.
    pub max_multiplier_bps: u32,
    pub max_payout_bps: u16,
    pub max_token_open_bps: u16,
    pub max_total_open_bps: u16,
    /// Per token per UTC day: what was paid out plus what is still open.
    pub max_token_daily_bps: u16,
    /// The reserve target is the larger of this and `reserve_multiple_pct` of the 5-week peak open liability.
    pub min_reserve: u64,
    pub reserve_multiple_pct: u16,
    /// Share of the capital above the reserve target that each sweep sends to the boost vault.
    pub surplus_share_bps: u16,
    pub sweep_interval: i64,
    /// A hit only counts this long after the call was placed.
    pub min_hit_delay: i64,
    /// If the keeper hasn't settled a call this long after its deadline, the caller can take a full refund.
    pub settle_grace: i64,
    pub paused: bool,
}

/// Per token: what the vault stands to pay on it.
#[account]
#[derive(InitSpace)]
pub struct Exposure {
    pub mint: Pubkey,
    pub open_liability: u64,
    /// UTC day number that `paid_today` is for.
    pub day: i64,
    pub paid_today: u64,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum CallStatus {
    Open,
    Hit,
    Miss,
    /// Price data went missing without a collapse, or the keeper never settled: the full stake back.
    Refunded,
    /// The caller traded the token while the call was open: the full stake back, and no win.
    Void,
}

/// One caller's call. The terms were quoted by the keeper and can't change after it's placed.
#[account]
#[derive(InitSpace)]
pub struct Call {
    pub user: Pubkey,
    /// Kept at fixed offsets so clients can filter on them: 40 and 41.
    pub status: CallStatus,
    /// True once this call no longer reserves any of the wallet's $WIG.
    pub capacity_released: bool,
    pub mint: Pubkey,
    pub side: Side,
    pub nonce: u64,
    /// USD scaled by PRICE_SCALE.
    pub entry_price: u64,
    pub target_price: u64,
    pub placed_ts: i64,
    pub deadline_ts: i64,
    pub settled_ts: i64,
    /// When the target was reached. Zero unless it hit.
    pub hit_ts: i64,
    pub stake: u64,
    pub at_risk: u64,
    pub risk: u8,
    /// 10_000 is 1x.
    pub multiplier_bps: u32,
    /// The chance shown when quoted, in basis points.
    pub chance_bps: u16,
    /// At-risk × multiplier: what a hit pays on top of the stake that wasn't at risk.
    pub payout: u64,
    /// What the caller received at settlement.
    pub paid: u64,
    /// Lamports of the wallet's $WIG value this call reserves. Zero means no boost.
    pub eligible: u64,
    /// Boost multiplier in percent when the call was placed. A later rise doesn't count.
    pub multiplier_pct: u8,
    pub boost_epoch: Option<u64>,
    pub boost_claimed: bool,
    /// Raw $WIG.
    pub boost_paid: u64,
    pub bump: u8,
}

impl Call {
    pub fn is_final(&self) -> bool {
        self.status != CallStatus::Open
    }
}

/// The keeper's offer for one call, signed with its key in an Ed25519 instruction just before `place_call`.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub struct Quote {
    pub user: Pubkey,
    pub mint: Pubkey,
    pub side: Side,
    pub entry_price: u64,
    pub target_price: u64,
    /// Seconds from placing to the deadline.
    pub duration: u32,
    pub stake: u64,
    pub risk: u8,
    pub multiplier_bps: u32,
    pub chance_bps: u16,
    /// Most this call may pay: a quarter of what it would cost to push the token's pool to the target.
    pub max_payout: u64,
    pub expires_ts: i64,
    /// Chosen by the keeper. Also the call account's seed, so a quote can be used once.
    pub nonce: u64,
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
/// The vault's surplus share lands here as SOL, for the distribution wallet to swap into $WIG.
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
    /// What every call that hit this epoch paid. Lamports.
    pub total_win: u64,
    /// The same for callers who hold $WIG, capped at the value they reserved, times their boost multipliers.
    /// The pot is shared by this.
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
