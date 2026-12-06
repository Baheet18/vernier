pub mod constants;
pub mod errors;
pub mod instructions;
pub mod state;

use anchor_lang::prelude::*;

pub use constants::*;
pub use errors::*;
pub use instructions::*;
pub use state::*;

declare_id!("qJuxmeLCLwMwjQCAnan2GAanW4cU6DRqEsYEWf5yZj5");

#[program]
pub mod precision_pools {
    use super::*;

    pub fn initialize_pool(ctx: Context<InitializePool>, args: InitializePoolArgs) -> Result<()> {
        instructions::initialize_pool::handle_initialize_pool(ctx, args)
    }

    pub fn enter_pool(ctx: Context<EnterPool>, args: EnterPoolArgs) -> Result<()> {
        instructions::enter_pool::handle_enter_pool(ctx, args)
    }

    /// Permissionless. The first Pyth price whose publish time sits in
    /// `[settle_ts, settle_ts + 30s]` fixes the pool. It cannot be replaced.
    pub fn settle_pool(ctx: Context<SettlePool>) -> Result<()> {
        instructions::settle_pool::handle_settle_pool(ctx)
    }

    /// Permissionless crank. Scores one entry so a crowded pool never has to
    /// fit every entrant into a single transaction.
    pub fn score_entry(ctx: Context<ScoreEntry>) -> Result<()> {
        instructions::score_entry::handle_score_entry(ctx)
    }

    /// Pays `total_stake * weight / total_weight` once every entry is scored.
    /// Refunds the stake when the pool was unwound, or when every weight is zero.
    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        instructions::claim::handle_claim(ctx)
    }

    /// Permissionless full refund once the 30s window has been missed by five minutes.
    pub fn enable_refund(ctx: Context<EnableRefund>) -> Result<()> {
        instructions::enable_refund::handle_enable_refund(ctx)
    }

    /// Sends leftover floor-rounding dust to the pool authority after every claim.
    pub fn sweep_dust(ctx: Context<SweepDust>) -> Result<()> {
        instructions::sweep_dust::handle_sweep_dust(ctx)
    }
}
