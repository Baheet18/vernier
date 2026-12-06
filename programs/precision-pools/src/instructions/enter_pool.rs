use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

use crate::constants::ENTRY_SEED;
use crate::errors::PrecisionPoolError;
use crate::state::{Entered, Entry, Pool};

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct EnterPoolArgs {
    pub target_price: u64,
    pub stake: u64,
    pub builder_code: [u8; 16],
}

#[derive(Accounts)]
pub struct EnterPool<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(mut)]
    pub pool: Account<'info, Pool>,
    #[account(
        init,
        payer = user,
        space = 8 + Entry::INIT_SPACE,
        seeds = [ENTRY_SEED, pool.key().as_ref(), user.key().as_ref()],
        bump,
    )]
    pub entry: Account<'info, Entry>,
    #[account(
        mut,
        constraint = user_token.mint == pool.usdc_mint @ PrecisionPoolError::TokenAccountMismatch,
        constraint = user_token.owner == user.key() @ PrecisionPoolError::TokenAccountMismatch,
    )]
    pub user_token: Account<'info, TokenAccount>,
    #[account(
        mut,
        address = pool.vault @ PrecisionPoolError::TokenAccountMismatch,
    )]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn handle_enter_pool(ctx: Context<EnterPool>, args: EnterPoolArgs) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let pool = &mut ctx.accounts.pool;
    require!(now < pool.lock_ts, PrecisionPoolError::LockPassed);
    require!(
        !pool.is_settled && !pool.refund_enabled,
        PrecisionPoolError::PoolClosed
    );
    require!(args.stake > 0, PrecisionPoolError::ZeroStake);
    require!(args.target_price > 0, PrecisionPoolError::TargetPriceInvalid);

    token::transfer(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.user_token.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
                authority: ctx.accounts.user.to_account_info(),
            },
        ),
        args.stake,
    )?;

    pool.total_stake = pool
        .total_stake
        .checked_add(args.stake)
        .ok_or(PrecisionPoolError::TotalStakeOverflow)?;
    pool.entry_count = pool
        .entry_count
        .checked_add(1)
        .ok_or(PrecisionPoolError::TotalStakeOverflow)?;

    let entry = &mut ctx.accounts.entry;
    entry.pool = pool.key();
    entry.user = ctx.accounts.user.key();
    entry.target_price = args.target_price;
    entry.stake = args.stake;
    entry.builder_code = args.builder_code;
    entry.weight = 0;
    entry.is_scored = false;
    entry.is_claimed = false;
    entry.bump = ctx.bumps.entry;

    emit!(Entered {
        pool: pool.key(),
        user: entry.user,
        target_price: entry.target_price,
        stake: entry.stake,
        builder_code: entry.builder_code,
    });
    Ok(())
}
