use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

use crate::constants::{ENTRY_SEED, POOL_SEED};
use crate::errors::PrecisionPoolError;
use crate::state::{Claimed, Entry, Pool};

#[derive(Accounts)]
pub struct Claim<'info> {
    pub user: Signer<'info>,
    #[account(mut)]
    pub pool: Account<'info, Pool>,
    #[account(
        mut,
        seeds = [ENTRY_SEED, pool.key().as_ref(), user.key().as_ref()],
        bump = entry.bump,
        constraint = entry.user == user.key() @ PrecisionPoolError::ClaimantMismatch,
    )]
    pub entry: Account<'info, Entry>,
    #[account(
        mut,
        address = pool.vault @ PrecisionPoolError::TokenAccountMismatch,
    )]
    pub vault: Account<'info, TokenAccount>,
    #[account(
        mut,
        constraint = user_token.mint == pool.usdc_mint @ PrecisionPoolError::TokenAccountMismatch,
        constraint = user_token.owner == user.key() @ PrecisionPoolError::TokenAccountMismatch,
    )]
    pub user_token: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

pub fn handle_claim(ctx: Context<Claim>) -> Result<()> {
    let pool = &mut ctx.accounts.pool;
    let entry = &mut ctx.accounts.entry;
    require!(!entry.is_claimed, PrecisionPoolError::AlreadyClaimed);

    let (amount, refund) = if pool.refund_enabled {
        (entry.stake, true)
    } else {
        require!(pool.is_settled, PrecisionPoolError::PoolNotSettled);
        require!(
            pool.scored_count == pool.entry_count,
            PrecisionPoolError::ScoringIncomplete
        );
        require!(entry.is_scored, PrecisionPoolError::EntryNotScored);
        if pool.total_weight == 0 {
            (entry.stake, true)
        } else {
            let paid = precision_math::payout_amount(pool.total_stake, entry.weight, pool.total_weight)
                .map_err(|_| error!(PrecisionPoolError::PayoutOverflow))?;
            (paid, false)
        }
    };

    if amount > 0 {
        let pool_id = pool.pool_id.to_le_bytes();
        let bump = [pool.bump];
        let seeds: &[&[u8]] = &[POOL_SEED, &pool_id, &bump];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.vault.to_account_info(),
                    to: ctx.accounts.user_token.to_account_info(),
                    authority: pool.to_account_info(),
                },
                &[seeds],
            ),
            amount,
        )?;
    }

    entry.is_claimed = true;
    pool.claimed_count = pool
        .claimed_count
        .checked_add(1)
        .ok_or(PrecisionPoolError::PayoutOverflow)?;

    emit!(Claimed {
        pool: pool.key(),
        user: entry.user,
        amount,
        refund,
    });
    Ok(())
}
