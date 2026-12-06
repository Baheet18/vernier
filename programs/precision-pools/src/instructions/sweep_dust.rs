use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

use crate::constants::POOL_SEED;
use crate::errors::PrecisionPoolError;
use crate::state::{DustSwept, Pool};

#[derive(Accounts)]
pub struct SweepDust<'info> {
    #[account(mut)]
    pub pool: Account<'info, Pool>,
    #[account(
        mut,
        address = pool.vault @ PrecisionPoolError::TokenAccountMismatch,
    )]
    pub vault: Account<'info, TokenAccount>,
    #[account(
        mut,
        constraint = destination.mint == pool.usdc_mint @ PrecisionPoolError::TokenAccountMismatch,
        constraint = destination.owner == pool.authority @ PrecisionPoolError::TokenAccountMismatch,
    )]
    pub destination: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

pub fn handle_sweep_dust(ctx: Context<SweepDust>) -> Result<()> {
    let pool = &ctx.accounts.pool;
    let resolved = (pool.is_settled || pool.refund_enabled) && pool.claimed_count == pool.entry_count;
    require!(resolved, PrecisionPoolError::DustNotReady);
    let amount = ctx.accounts.vault.amount;
    require!(amount > 0, PrecisionPoolError::NothingToSweep);

    let pool_id = pool.pool_id.to_le_bytes();
    let bump = [pool.bump];
    let seeds: &[&[u8]] = &[POOL_SEED, &pool_id, &bump];
    token::transfer(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.vault.to_account_info(),
                to: ctx.accounts.destination.to_account_info(),
                authority: pool.to_account_info(),
            },
            &[seeds],
        ),
        amount,
    )?;

    emit!(DustSwept {
        pool: pool.key(),
        amount,
        destination: ctx.accounts.destination.key(),
    });
    Ok(())
}
