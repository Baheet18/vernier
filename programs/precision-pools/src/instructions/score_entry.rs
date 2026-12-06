use anchor_lang::prelude::*;

use crate::errors::PrecisionPoolError;
use crate::state::{Entry, Pool, Scored};

#[derive(Accounts)]
pub struct ScoreEntry<'info> {
    #[account(mut)]
    pub pool: Account<'info, Pool>,
    #[account(
        mut,
        constraint = entry.pool == pool.key() @ PrecisionPoolError::TokenAccountMismatch,
    )]
    pub entry: Account<'info, Entry>,
}

pub fn handle_score_entry(ctx: Context<ScoreEntry>) -> Result<()> {
    let pool = &mut ctx.accounts.pool;
    require!(pool.is_settled, PrecisionPoolError::PoolNotSettled);
    require!(!pool.refund_enabled, PrecisionPoolError::ScoringClosed);

    let entry = &mut ctx.accounts.entry;
    require!(!entry.is_scored, PrecisionPoolError::AlreadyScored);

    let scored = precision_math::score(
        entry.target_price,
        pool.settled_price,
        entry.stake,
        pool.sigma_bps,
        pool.exact_band_bps,
        pool.bonus_multiplier_bps,
    )
    .map_err(|_| error!(PrecisionPoolError::WeightOverflow))?;

    entry.weight = scored.weight;
    entry.is_scored = true;
    pool.total_weight = pool
        .total_weight
        .checked_add(scored.weight)
        .ok_or(PrecisionPoolError::WeightOverflow)?;
    pool.scored_count = pool
        .scored_count
        .checked_add(1)
        .ok_or(PrecisionPoolError::WeightOverflow)?;

    emit!(Scored {
        pool: pool.key(),
        user: entry.user,
        weight: entry.weight,
        scored_count: pool.scored_count,
    });
    Ok(())
}
