use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};

use crate::constants::*;
use crate::errors::PrecisionPoolError;
use crate::state::{Pool, PoolInitialized};

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct InitializePoolArgs {
    pub pool_id: u64,
    pub lock_ts: i64,
    pub settle_ts: i64,
    pub sigma_bps: u32,
    pub exact_band_bps: u32,
    pub bonus_multiplier_bps: u32,
    pub pyth_feed_id: [u8; 32],
}

#[derive(Accounts)]
#[instruction(args: InitializePoolArgs)]
pub struct InitializePool<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        init,
        payer = authority,
        space = 8 + Pool::INIT_SPACE,
        seeds = [POOL_SEED, &args.pool_id.to_le_bytes()],
        bump,
    )]
    pub pool: Account<'info, Pool>,
    pub usdc_mint: Account<'info, Mint>,
    #[account(
        init,
        payer = authority,
        seeds = [VAULT_SEED, pool.key().as_ref()],
        bump,
        token::mint = usdc_mint,
        token::authority = pool,
    )]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn handle_initialize_pool(ctx: Context<InitializePool>, args: InitializePoolArgs) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(args.lock_ts > now, PrecisionPoolError::LockNotInFuture);
    let earliest_settle = args
        .lock_ts
        .checked_add(MIN_LOCK_GAP_SECS)
        .ok_or(PrecisionPoolError::LockGapTooSmall)?;
    require!(
        args.settle_ts >= earliest_settle,
        PrecisionPoolError::LockGapTooSmall
    );
    require!(
        (MIN_SIGMA_BPS..=MAX_SIGMA_BPS).contains(&args.sigma_bps),
        PrecisionPoolError::SigmaInvalid
    );
    require!(
        args.exact_band_bps <= MAX_EXACT_BAND_BPS,
        PrecisionPoolError::ExactBandInvalid
    );
    require!(
        (MIN_BONUS_BPS..=MAX_BONUS_BPS).contains(&args.bonus_multiplier_bps),
        PrecisionPoolError::BonusInvalid
    );
    require!(
        args.pyth_feed_id != [0u8; 32],
        PrecisionPoolError::FeedIdInvalid
    );

    let pool = &mut ctx.accounts.pool;
    pool.authority = ctx.accounts.authority.key();
    pool.pool_id = args.pool_id;
    pool.usdc_mint = ctx.accounts.usdc_mint.key();
    pool.vault = ctx.accounts.vault.key();
    pool.pyth_feed_id = args.pyth_feed_id;
    pool.lock_ts = args.lock_ts;
    pool.settle_ts = args.settle_ts;
    pool.sigma_bps = args.sigma_bps;
    pool.exact_band_bps = args.exact_band_bps;
    pool.bonus_multiplier_bps = args.bonus_multiplier_bps;
    pool.fee_bps = FEE_BPS_V1;
    pool.entry_count = 0;
    pool.scored_count = 0;
    pool.claimed_count = 0;
    pool.total_stake = 0;
    pool.total_weight = 0;
    pool.settled_price = 0;
    pool.settled_publish_time = 0;
    pool.is_settled = false;
    pool.refund_enabled = false;
    pool.bump = ctx.bumps.pool;
    pool.vault_bump = ctx.bumps.vault;
    pool.min_lock_gap_secs = MIN_LOCK_GAP_SECS;

    emit!(PoolInitialized {
        pool: pool.key(),
        pool_id: pool.pool_id,
        lock_ts: pool.lock_ts,
        settle_ts: pool.settle_ts,
        sigma_bps: pool.sigma_bps,
        feed_id: pool.pyth_feed_id,
    });
    Ok(())
}
