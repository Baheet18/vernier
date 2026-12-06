use anchor_lang::prelude::*;
use pyth_solana_receiver_sdk::price_update::{PriceUpdateV2, VerificationLevel};

use crate::constants::{MIN_PYTH_SIGNATURES, SETTLEMENT_WINDOW_SECS};
use crate::errors::PrecisionPoolError;
use crate::state::{Pool, Settled};

#[derive(Accounts)]
pub struct SettlePool<'info> {
    #[account(mut)]
    pub pool: Account<'info, Pool>,
    /// CHECK: Borrowed and deserialized as `PriceUpdateV2`. The owner must be the
    /// Pyth Solana receiver, and the feed id, verification level and publish time
    /// are checked below. Anchor's typed account would do the same owner check.
    pub price_update: UncheckedAccount<'info>,
}

pub fn handle_settle_pool(ctx: Context<SettlePool>) -> Result<()> {
    let pool = &mut ctx.accounts.pool;
    require!(!pool.is_settled, PrecisionPoolError::AlreadySettled);
    require!(!pool.refund_enabled, PrecisionPoolError::SettleAfterRefund);

    let info = ctx.accounts.price_update.to_account_info();
    require!(
        info.owner == &PriceUpdateV2::owner(),
        PrecisionPoolError::InvalidPriceUpdate
    );
    let raw = info.try_borrow_data()?;
    let mut data: &[u8] = &raw;
    let update = PriceUpdateV2::try_deserialize(&mut data)
        .map_err(|_| error!(PrecisionPoolError::InvalidPriceUpdate))?;
    drop(raw);

    let minimum = VerificationLevel::Partial {
        num_signatures: MIN_PYTH_SIGNATURES,
    };
    require!(
        update.verification_level.gte(minimum),
        PrecisionPoolError::UnverifiedPrice
    );

    let price = update
        .get_price_unchecked(&pool.pyth_feed_id)
        .map_err(|_| error!(PrecisionPoolError::InvalidFeed))?;

    let window_end = pool
        .settle_ts
        .checked_add(SETTLEMENT_WINDOW_SECS)
        .ok_or(PrecisionPoolError::PriceOutOfWindow)?;
    require!(
        price.publish_time >= pool.settle_ts && price.publish_time <= window_end,
        PrecisionPoolError::PriceOutOfWindow
    );

    let settled_price = precision_math::normalize_price(price.price, price.exponent)
        .map_err(|_| error!(PrecisionPoolError::InvalidPrice))?;

    pool.settled_price = settled_price;
    pool.settled_publish_time = price.publish_time;
    pool.is_settled = true;

    emit!(Settled {
        pool: pool.key(),
        settled_price,
        publish_time: price.publish_time,
    });
    Ok(())
}
