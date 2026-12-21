use anchor_lang::prelude::*;

#[error_code]
pub enum WigError {
    #[msg("Signer is not allowed to do this")]
    Unauthorized,
    #[msg("Math overflow")]
    MathOverflow,
    #[msg("Duration must be 1h, 4h, 24h, 7d or 30d")]
    InvalidDuration,
    #[msg("Risk limits must be 5-100 in steps of 5, min <= max")]
    InvalidRiskLimits,
    #[msg("Risk must be within the limits, in steps of 5")]
    InvalidRisk,
    #[msg("Stake is too small to put anything at risk")]
    StakeTooSmall,
    #[msg("A round is already taking calls for this token and expiry")]
    RoundAlreadyOpen,
    #[msg("Calls are closed for this round")]
    CallsClosed,
    #[msg("Too early")]
    TooEarly,
    #[msg("Too late")]
    TooLate,
    #[msg("Round is not in the right status")]
    WrongStatus,
    #[msg("One side has nothing at risk; cancel the round instead")]
    OneSided,
    #[msg("Round cannot be cancelled")]
    NotCancellable,
    #[msg("Price must be greater than zero")]
    InvalidPrice,
    #[msg("Already claimed")]
    AlreadyClaimed,
    #[msg("Claim the round payout first")]
    ClaimPayoutFirst,
    #[msg("Position is not eligible for boost")]
    NoBoost,
    #[msg("Epoch is not in the right state")]
    WrongEpochState,
    #[msg("Boost claim window has ended")]
    BoostExpired,
    #[msg("Round still owes payouts")]
    PayoutsOutstanding,
    #[msg("There is no SOL to sweep")]
    NothingToSweep,
    #[msg("Vault balance is too low")]
    InsufficientVault,
    #[msg("You don't have that much $WIG staked")]
    NotEnoughStaked,
    #[msg("Your open calls are using this $WIG. Wait for them to settle, or unstake less")]
    CapacityInUse,
    #[msg("Nothing is waiting to be withdrawn")]
    NothingToWithdraw,
    #[msg("The 7 day unstaking cooldown isn't over yet")]
    CooldownActive,
    #[msg("Pass the user's stake account")]
    MissingStake,
    #[msg("Boost capacity was already released")]
    AlreadyReleased,
    #[msg("Release the position's boost capacity first")]
    ReleaseCapacityFirst,
    #[msg("You've reached the boost limit for this epoch")]
    BoostCapReached,
}
