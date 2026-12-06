use anchor_lang::prelude::*;

use crate::constants::REFUND_GRACE_SECS;
use crate::errors::PrecisionPoolError;
use crate::state::{Pool, RefundEnabled};

#[derive(Accounts)]
pub struct EnableRefund<'info> {
    #[account(mut)]
    pub pool: Account<'info, Pool>,
}

/// Opens a full refund of every stake.
///
/// A wider fallback price would still pay the pool out on a print from a
/// different moment than the expiry. That changes the bet. Returning every
/// stake is smaller, has no second oracle path, and cannot strand funds when
/// Pyth publishes nothing inside the 30 second window. A pool with zero
/// entries can be closed the same way. A pool with one entry is paid in full
/// either by a normal settlement or by this refund.
pub fn handle_enable_refund(ctx: Context<EnableRefund>) -> Result<()> {
    let pool = &mut ctx.accounts.pool;
    require!(!pool.is_settled, PrecisionPoolError::AlreadySettled);
    require!(!pool.refund_enabled, PrecisionPoolError::RefundAlreadyEnabled);

    let now = Clock::get()?.unix_timestamp;
    let open_at = pool
        .settle_ts
        .checked_add(REFUND_GRACE_SECS)
        .ok_or(PrecisionPoolError::RefundNotReady)?;
    require!(now >= open_at, PrecisionPoolError::RefundNotReady);

    pool.refund_enabled = true;
    emit!(RefundEnabled { pool: pool.key() });
    Ok(())
}
