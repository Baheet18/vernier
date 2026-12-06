use anchor_lang::prelude::*;

#[error_code]
pub enum PrecisionPoolError {
    #[msg("lock timestamp must be in the future")]
    LockNotInFuture,
    #[msg("settlement must be at least the minimum gap after the lock")]
    LockGapTooSmall,
    #[msg("sigma must be between 1 and 100000 basis points")]
    SigmaInvalid,
    #[msg("exact band must be at most 100000 basis points")]
    ExactBandInvalid,
    #[msg("bonus multiplier must be between 10000 and 100000 basis points")]
    BonusInvalid,
    #[msg("price feed id is empty")]
    FeedIdInvalid,
    #[msg("the entry window is closed")]
    LockPassed,
    #[msg("this pool is no longer taking entries")]
    PoolClosed,
    #[msg("stake must be greater than zero")]
    ZeroStake,
    #[msg("target price must be greater than zero")]
    TargetPriceInvalid,
    #[msg("adding this stake would overflow the pot")]
    TotalStakeOverflow,
    #[msg("you already have an entry in this pool")]
    AlreadyEntered,
    #[msg("the pool is already settled")]
    AlreadySettled,
    #[msg("refunds are open, so this pool can no longer be settled")]
    SettleAfterRefund,
    #[msg("price update account is not a Pyth PriceUpdateV2 owned by the receiver")]
    InvalidPriceUpdate,
    #[msg("price update is for a different feed")]
    InvalidFeed,
    #[msg("price update does not have enough guardian signatures")]
    UnverifiedPrice,
    #[msg("price publish time is outside the 30 second settlement window")]
    PriceOutOfWindow,
    #[msg("Pyth price could not be read")]
    InvalidPrice,
    #[msg("the pool is not settled")]
    PoolNotSettled,
    #[msg("this entry has already been scored")]
    AlreadyScored,
    #[msg("scoring is not open")]
    ScoringClosed,
    #[msg("weight update overflowed")]
    WeightOverflow,
    #[msg("not every entry has been scored yet")]
    ScoringIncomplete,
    #[msg("this entry has not been scored")]
    EntryNotScored,
    #[msg("this entry has already been claimed")]
    AlreadyClaimed,
    #[msg("only the wallet that entered can claim")]
    ClaimantMismatch,
    #[msg("payout maths overflowed")]
    PayoutOverflow,
    #[msg("refunds are not open yet")]
    RefundNotReady,
    #[msg("refunds are already open")]
    RefundAlreadyEnabled,
    #[msg("dust can be swept only after every entry is claimed")]
    DustNotReady,
    #[msg("there is no dust to sweep")]
    NothingToSweep,
    #[msg("token account does not match this pool")]
    TokenAccountMismatch,
}
