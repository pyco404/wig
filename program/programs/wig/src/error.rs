use anchor_lang::prelude::*;

#[error_code]
pub enum WigError {
    #[msg("Signer is not allowed to do this")]
    Unauthorized,
    #[msg("Math overflow")]
    MathOverflow,
    #[msg("Risk limits must be 5-100 in steps of 5, min <= max")]
    InvalidRiskLimits,
    #[msg("Risk must be within the limits, in steps of 5")]
    InvalidRisk,
    #[msg("Stake is too small to put anything at risk")]
    StakeTooSmall,
    #[msg("Too early")]
    TooEarly,
    #[msg("Too late")]
    TooLate,
    #[msg("Price must be greater than zero")]
    InvalidPrice,
    #[msg("Already claimed")]
    AlreadyClaimed,
    #[msg("Not eligible for boost")]
    NoBoost,
    #[msg("Epoch is not in the right state")]
    WrongEpochState,
    #[msg("Boost claim window has ended")]
    BoostExpired,
    #[msg("There is no SOL to sweep")]
    NothingToSweep,
    #[msg("Vault balance is too low")]
    InsufficientVault,
    #[msg("Pass the $WIG mint along with the holding")]
    MissingMint,
    #[msg("Pass the user's holding account")]
    MissingHolding,
    #[msg("Open calls still use this holding")]
    HoldingInUse,
    #[msg("Boost capacity was already released")]
    AlreadyReleased,
    #[msg("Release the call's boost capacity first")]
    ReleaseCapacityFirst,
    #[msg("This win's boost can still be claimed")]
    BoostPending,
    #[msg("You've reached the boost limit for this epoch")]
    BoostCapReached,
    #[msg("Boost tiers must rise from above 0%, with multipliers from 1x to 2x")]
    InvalidTiers,
    #[msg("The boost limit per win must be above zero")]
    InvalidBoostRatio,
    #[msg("Place the call with a quote signed by the keeper, in the instruction just before it")]
    MissingQuote,
    #[msg("The quote doesn't match this call or wasn't signed by the keeper")]
    BadQuote,
    #[msg("The quote has expired; get a new one")]
    QuoteExpired,
    #[msg("Calls can run for 1, 2, 4, 6, 12 or 24 hours")]
    InvalidDuration,
    #[msg("The target must be above the price for Up and below it for Down")]
    InvalidTarget,
    #[msg("The multiplier is above the vault's limit")]
    MultiplierTooHigh,
    #[msg("The vault can't take a call this big right now")]
    PayoutTooLarge,
    #[msg("The vault already stands to pay too much on this token")]
    TokenLimit,
    #[msg("The vault already stands to pay too much on open calls")]
    VaultLimit,
    #[msg("This token's payouts for today have reached their limit")]
    DailyLimit,
    #[msg("Too big for this token's pool: it would be cheap to move the price to the target")]
    PumpLimit,
    #[msg("Calls are paused")]
    Paused,
    #[msg("This call isn't open")]
    NotOpen,
    #[msg("This call is still open")]
    StillOpen,
    #[msg("The vault limits must be above zero and within their maximums")]
    InvalidParams,
    #[msg("That would leave the vault unable to cover its open calls")]
    WouldUnderfund,
    #[msg("Not a leftover account from rounds, or it still holds funds")]
    NotLegacy,
    #[msg("The amount must be above zero")]
    ZeroAmount,
    #[msg("That $WIG is promised to winners who haven't claimed yet")]
    BoostPromised,
}
