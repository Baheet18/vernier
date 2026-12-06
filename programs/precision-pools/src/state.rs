use anchor_lang::prelude::*;

/// Shared pot for one asset and one expiry.
///
/// The authority is metadata only. Settlement is permissionless and reads Pyth.
/// The authority cannot move stakes, change the target window, or pick a price.
#[account]
#[derive(InitSpace)]
pub struct Pool {
    pub authority: Pubkey,
    pub pool_id: u64,
    pub usdc_mint: Pubkey,
    /// Token account whose authority is this pool PDA.
    pub vault: Pubkey,
    pub pyth_feed_id: [u8; 32],
    pub lock_ts: i64,
    pub settle_ts: i64,
    /// Expected log-volatility over the pool's life. 600 = 0.06.
    pub sigma_bps: u32,
    /// `z <= exact_band_bps / 10_000` receives the bonus. 2500 = 0.25.
    pub exact_band_bps: u32,
    /// Bonus inside the exact band. 15000 = 1.5x. Outside the band the bonus is 1.
    pub bonus_multiplier_bps: u32,
    /// Initialised to 0. Reserved for a future builder-code fee split.
    pub fee_bps: u16,
    pub entry_count: u32,
    pub scored_count: u32,
    pub claimed_count: u32,
    pub total_stake: u64,
    /// Sum of entry weights. Zero means every claim is a full refund.
    pub total_weight: u128,
    /// Settlement price in 1e8 USD units. Zero until settled.
    pub settled_price: u64,
    pub settled_publish_time: i64,
    pub is_settled: bool,
    /// Set by `enable_refund` when Pyth missed the 30 second window.
    pub refund_enabled: bool,
    pub bump: u8,
    pub vault_bump: u8,
    /// Copied from the program constant so the rule that was enforced is visible.
    pub min_lock_gap_secs: i64,
}

/// One wallet, one target, one pool.
#[account]
#[derive(InitSpace)]
pub struct Entry {
    pub pool: Pubkey,
    pub user: Pubkey,
    /// Same 1e8 USD scale as `Pool::settled_price`.
    pub target_price: u64,
    pub stake: u64,
    /// Distribution tag such as `PHOENIX_PLUGIN` or `DIRECT`. Unused bytes are zero.
    pub builder_code: [u8; 16],
    pub weight: u128,
    pub is_scored: bool,
    pub is_claimed: bool,
    pub bump: u8,
}

#[event]
pub struct PoolInitialized {
    pub pool: Pubkey,
    pub pool_id: u64,
    pub lock_ts: i64,
    pub settle_ts: i64,
    pub sigma_bps: u32,
    pub feed_id: [u8; 32],
}

#[event]
pub struct Entered {
    pub pool: Pubkey,
    pub user: Pubkey,
    pub target_price: u64,
    pub stake: u64,
    pub builder_code: [u8; 16],
}

#[event]
pub struct Settled {
    pub pool: Pubkey,
    pub settled_price: u64,
    pub publish_time: i64,
}

#[event]
pub struct Scored {
    pub pool: Pubkey,
    pub user: Pubkey,
    pub weight: u128,
    pub scored_count: u32,
}

#[event]
pub struct Claimed {
    pub pool: Pubkey,
    pub user: Pubkey,
    pub amount: u64,
    pub refund: bool,
}

#[event]
pub struct RefundEnabled {
    pub pool: Pubkey,
}

#[event]
pub struct DustSwept {
    pub pool: Pubkey,
    pub amount: u64,
    pub destination: Pubkey,
}
