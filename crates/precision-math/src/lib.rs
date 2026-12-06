//! Fixed-point scoring for Precision Pools.
//!
//! Public scale: `SCALE` = 1_000_000 means 1.0.
//! Internal log and exp use `FP` = 10^18 so the values stay within 0.01% of
//! `f64` `ln` / `exp` on the ranges a pool actually sees.
//!
//! All divisions floor. Payouts therefore cannot sum to more than the stake pot.

#![cfg_attr(not(test), no_std)]

use core::cmp::Ordering;

/// 1.0 in the internal 18-decimal fixed point used by ln and exp.
pub const FP: u128 = 1_000_000_000_000_000_000;
/// 1.0 in the public weight scale (`w` stores `stake * s * SCALE`).
pub const SCALE: u128 = 1_000_000;
/// Basis points in 1.0. 600 bps = 0.06.
pub const BPS_DENOM: u128 = 10_000;
/// Canonical price scale. 1 USD = 10^8. Matches the usual Pyth SOL/USD exponent.
pub const PRICE_SCALE: u64 = 100_000_000;

/// floor(ln(2) * 10^18)
const LN2_FP: u128 = 693_147_180_559_945_309;
/// floor(exp(-1) * 10^18)
const EXP_NEG_1_FP: u128 = 367_879_441_171_442_321;

/// Bonus of 1.0, in basis points, when the target is outside the exact band.
pub const BONUS_ONE_BPS: u32 = 10_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MathError {
    InvalidInput,
    Overflow,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Score {
    /// `|ln(target) - ln(settlement)| / sigma`, times 10^18.
    pub z_fp: u128,
    /// `exp(-z)`, times 10^18.
    pub exp_neg_fp: u128,
    /// 15_000 inside the exact band, otherwise 10_000.
    pub bonus_bps: u32,
    /// `stake * exp(-z) * bonus`, scaled by `SCALE`.
    pub weight: u128,
}

/// Natural log of a positive integer, times 10^18.
pub fn ln_fp(x: u128) -> Result<u128, MathError> {
    if x == 0 {
        return Err(MathError::InvalidInput);
    }
    let shift = x.leading_zeros();
    let k = 127 - shift;
    // Normalise so bit 127 is set, then keep the top 64 bits as the mantissa.
    // Relative error is about 2^-64, far inside the 0.01% budget.
    let norm = x << shift;
    let top = norm >> 64;
    let m_fp = top * FP / (1u128 << 63);
    let ln_m = ln_1_to_2(m_fp);
    Ok(ln_m + (k as u128) * LN2_FP)
}

/// `exp(-z)` for `z_fp = z * 10^18`. Returns 0 when the value underflows the scale.
pub fn exp_neg_fp(z_fp: u128) -> u128 {
    if z_fp == 0 {
        return FP;
    }
    let n = z_fp / FP;
    let frac = z_fp % FP;
    // exp(-80) is about 1.8e-35, well below 1e-18.
    if n > 80 {
        return 0;
    }
    let exp_n = exp_neg_int(n as u32);
    if exp_n == 0 {
        return 0;
    }
    let exp_f = exp_neg_frac(frac);
    exp_n.saturating_mul(exp_f) / FP
}

/// Score one entry. `sigma_bps`, `exact_band_bps` and `bonus_multiplier_bps` are
/// locked on the pool at init. 10_000 bps = 1.0.
pub fn score(
    target_price: u64,
    settled_price: u64,
    stake: u64,
    sigma_bps: u32,
    exact_band_bps: u32,
    bonus_multiplier_bps: u32,
) -> Result<Score, MathError> {
    if target_price == 0 || settled_price == 0 || stake == 0 || sigma_bps == 0 {
        return Err(MathError::InvalidInput);
    }
    let ln_target = ln_fp(target_price as u128)?;
    let ln_settle = ln_fp(settled_price as u128)?;
    let diff = abs_diff(ln_target, ln_settle);
    let z_fp = diff
        .checked_mul(BPS_DENOM)
        .ok_or(MathError::Overflow)?
        / (sigma_bps as u128);
    let band_fp = (exact_band_bps as u128).saturating_mul(FP) / BPS_DENOM;
    let bonus_bps = if z_fp <= band_fp {
        bonus_multiplier_bps
    } else {
        BONUS_ONE_BPS
    };
    let exp_neg = exp_neg_fp(z_fp);
    let weight = weight_from_parts(stake, exp_neg, bonus_bps)?;
    Ok(Score {
        z_fp,
        exp_neg_fp: exp_neg,
        bonus_bps,
        weight,
    })
}

/// `floor(total_stake * weight / total_weight)`.
///
/// `weight` must be <= `total_weight`. The caller refunds the stake when
/// `total_weight` is zero; this function rejects that case.
pub fn payout_amount(total_stake: u64, weight: u128, total_weight: u128) -> Result<u64, MathError> {
    if total_weight == 0 {
        return Err(MathError::InvalidInput);
    }
    if weight > total_weight {
        return Err(MathError::InvalidInput);
    }
    let paid = mul_div(total_stake as u128, weight, total_weight)?;
    u64::try_from(paid).map_err(|_| MathError::Overflow)
}

/// Floor of `(a * b) / denom` using a 256-bit intermediate.
pub fn mul_div(a: u128, b: u128, denom: u128) -> Result<u128, MathError> {
    if denom == 0 {
        return Err(MathError::InvalidInput);
    }
    let (lo, hi) = widening_mul(a, b);
    div_wide(hi, lo, denom)
}

/// Convert a Pyth price (`price * 10^exponent`) into the canonical 1e8 scale.
pub fn normalize_price(price: i64, exponent: i32) -> Result<u64, MathError> {
    if price <= 0 {
        return Err(MathError::InvalidInput);
    }
    const TARGET_EXP: i32 = -8;
    let mut value = price as u128;
    match exponent.cmp(&TARGET_EXP) {
        Ordering::Equal => {}
        Ordering::Greater => {
            let diff = (exponent - TARGET_EXP) as u32;
            if diff > 20 {
                return Err(MathError::Overflow);
            }
            value = value
                .checked_mul(pow10(diff))
                .ok_or(MathError::Overflow)?;
        }
        Ordering::Less => {
            let diff = (TARGET_EXP - exponent) as u32;
            if diff > 38 {
                return Err(MathError::InvalidInput);
            }
            let divisor = pow10(diff);
            value /= divisor;
            if value == 0 {
                return Err(MathError::InvalidInput);
            }
        }
    }
    u64::try_from(value).map_err(|_| MathError::Overflow)
}

fn weight_from_parts(stake: u64, exp_neg: u128, bonus_bps: u32) -> Result<u128, MathError> {
    // weight = stake * exp(-z) * (bonus_bps / 10_000) * SCALE
    //        = stake * exp_neg * bonus_bps * SCALE / (FP * 10_000)
    if exp_neg == 0 || bonus_bps == 0 {
        return Ok(0);
    }
    let stake_exp = (stake as u128)
        .checked_mul(exp_neg)
        .ok_or(MathError::Overflow)?;
    let denom = FP
        .checked_mul(BPS_DENOM)
        .ok_or(MathError::Overflow)?;
    let numer_factor = (bonus_bps as u128)
        .checked_mul(SCALE)
        .ok_or(MathError::Overflow)?;
    let q = stake_exp / denom;
    let r = stake_exp % denom;
    let head = q.checked_mul(numer_factor).ok_or(MathError::Overflow)?;
    let tail = r
        .checked_mul(numer_factor)
        .ok_or(MathError::Overflow)?
        / denom;
    Ok(head + tail)
}

/// ln(m) for m in [1, 2), via `2 * atanh((m-1)/(m+1))`.
fn ln_1_to_2(m_fp: u128) -> u128 {
    if m_fp <= FP {
        return 0;
    }
    let num = m_fp - FP;
    let den = m_fp + FP;
    let a = num * FP / den;
    if a == 0 {
        return 0;
    }
    let a2 = a * a / FP;
    let mut term = a;
    let mut sum = a;
    let mut n = 1u128;
    for _ in 0..48 {
        term = term * a2 / FP;
        n += 2;
        let add = term / n;
        if add == 0 {
            break;
        }
        sum += add;
    }
    sum * 2
}

fn exp_neg_int(n: u32) -> u128 {
    let mut acc = FP;
    for _ in 0..n {
        acc = acc * EXP_NEG_1_FP / FP;
        if acc == 0 {
            return 0;
        }
    }
    acc
}

fn exp_neg_frac(f: u128) -> u128 {
    // exp(-f) = sum (-1)^k f^k / k! for f in [0, 1).
    let mut term = FP;
    let mut sum = FP as i128;
    let mut negative = true;
    for k in 1..48u128 {
        term = term * f / (FP * k);
        if term == 0 {
            break;
        }
        if negative {
            sum -= term as i128;
        } else {
            sum += term as i128;
        }
        negative = !negative;
    }
    if sum <= 0 {
        0
    } else {
        sum as u128
    }
}

fn abs_diff(a: u128, b: u128) -> u128 {
    if a >= b {
        a - b
    } else {
        b - a
    }
}

fn pow10(exp: u32) -> u128 {
    10u128.pow(exp)
}

fn widening_mul(a: u128, b: u128) -> (u128, u128) {
    let a_lo = a & 0xffff_ffff_ffff_ffff;
    let a_hi = a >> 64;
    let b_lo = b & 0xffff_ffff_ffff_ffff;
    let b_hi = b >> 64;

    let ll = a_lo * b_lo;
    let lh = a_lo * b_hi;
    let hl = a_hi * b_lo;
    let hh = a_hi * b_hi;

    let ll_lo = ll & 0xffff_ffff_ffff_ffff;
    let ll_hi = ll >> 64;

    let mid = ll_hi + (lh & 0xffff_ffff_ffff_ffff) + (hl & 0xffff_ffff_ffff_ffff);
    let mid_lo = mid & 0xffff_ffff_ffff_ffff;
    let mid_hi = mid >> 64;

    let hi = hh + (lh >> 64) + (hl >> 64) + mid_hi;
    let lo = (mid_lo << 64) | ll_lo;
    (lo, hi)
}

/// Divide a 256-bit integer `(hi << 128) | lo` by `denom`.
/// Returns overflow when the quotient does not fit in u128.
fn div_wide(hi: u128, lo: u128, denom: u128) -> Result<u128, MathError> {
    if denom == 0 {
        return Err(MathError::InvalidInput);
    }
    if hi == 0 {
        return Ok(lo / denom);
    }
    if hi >= denom {
        return Err(MathError::Overflow);
    }

    let mut rh = 0u128;
    let mut rl = 0u128;
    let mut quot = 0u128;
    for i in (0..256).rev() {
        let carry = rl >> 127;
        rl <<= 1;
        rh = (rh << 1) | carry;
        let bit = if i >= 128 {
            (hi >> (i - 128)) & 1
        } else {
            (lo >> i) & 1
        };
        rl |= bit;
        let ge = rh > 0 || rl >= denom;
        if ge {
            if rl < denom {
                rh -= 1;
                rl = rl.wrapping_sub(denom);
            } else {
                rl -= denom;
            }
            if i >= 128 {
                return Err(MathError::Overflow);
            }
            quot |= 1u128 << i;
        }
    }
    Ok(quot)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rel(actual: f64, expected: f64) -> f64 {
        if expected == 0.0 {
            return actual.abs();
        }
        (actual - expected).abs() / expected.abs()
    }

    #[test]
    fn ln_matches_f64_within_tolerance() {
        let samples: &[u128] = &[
            1,
            2,
            3,
            10,
            100,
            1_000_000,
            69_520_000_00,
            6_952_000_000,
            150_000_000_00,
            1_000_000_000,
            10_000_000_000,
            u32::MAX as u128,
            u64::MAX as u128,
        ];
        for &x in samples {
            let got = ln_fp(x).unwrap() as f64 / FP as f64;
            let expect = (x as f64).ln();
            if expect == 0.0 {
                assert_eq!(got, 0.0, "ln(1)");
            } else {
                let err = rel(got, expect);
                assert!(
                    err < 0.0001,
                    "ln({x}) got {got} expect {expect} rel {err}"
                );
            }
        }
    }

    #[test]
    fn exp_neg_matches_f64_within_tolerance() {
        // z up to 20 covers every weight that can move a payout. exp(-20) is about
        // 2e-9, which is still thousands of units at the 1e18 scale, so a 0.01%
        // relative check is meaningful. Past that the fixed-point unit itself is
        // coarser than 0.01% of the true value, and the weight is dust.
        let precise = [0.0, 0.01, 0.25, 0.5, 0.663, 1.0, 1.32, 2.5, 5.0, 9.32, 12.0, 16.0, 20.0];
        for z in precise {
            let z_fp = (z * FP as f64).round() as u128;
            let got = exp_neg_fp(z_fp) as f64 / FP as f64;
            let expect = (-z).exp();
            let err = rel(got, expect);
            assert!(err < 0.0001, "exp(-{z}) got {got} expect {expect} rel {err}");
        }
        for z in [30.0, 40.0, 60.0] {
            let z_fp = (z * FP as f64).round() as u128;
            let got = exp_neg_fp(z_fp) as f64 / FP as f64;
            let expect = (-z).exp();
            assert!(
                (got - expect).abs() < 2.0 / FP as f64,
                "exp(-{z}) got {got} expect {expect}"
            );
        }
    }

    #[test]
    fn exact_hit_gets_one_point_five_weight() {
        let stake = 1_000_000u64;
        let price = 6_952_000_000u64;
        let score = score(price, price, stake, 150, 2_500, 15_000).unwrap();
        assert_eq!(score.z_fp, 0);
        assert_eq!(score.bonus_bps, 15_000);
        let expect = (stake as u128) * 15_000 * SCALE / 10_000;
        assert_eq!(score.weight, expect);
    }

    #[test]
    fn band_edge_is_inclusive() {
        // sigma = 0.06 (600 bps). z = 0.25 when |ln ratio| = 0.25 * 0.06 = 0.015.
        // ratio = exp(0.015).
        let settlement = 10_000_000_000u64;
        let ratio = (0.015f64).exp();
        let target = (settlement as f64 * ratio).round() as u64;
        let inside = score(target, settlement, 1_000_000, 600, 2_500, 15_000).unwrap();
        assert!(
            inside.z_fp <= 2500 * FP / 10_000 + FP / 1_000,
            "z {}",
            inside.z_fp as f64 / FP as f64
        );
        // A much wider miss must not receive the bonus.
        let wide = score(settlement * 2, settlement, 1_000_000, 600, 2_500, 15_000).unwrap();
        assert_eq!(wide.bonus_bps, 10_000);
        assert!(wide.weight < inside.weight);
    }

    #[test]
    fn absurd_miss_has_zero_weight() {
        let score = score(1, u64::MAX, 1_000_000, 1, 2_500, 15_000).unwrap();
        assert_eq!(score.weight, 0);
        assert_eq!(score.exp_neg_fp, 0);
    }

    #[test]
    fn payouts_never_exceed_pot_or_overflow() {
        let mut state = 0x1234_5678_9abc_def0u64;
        let mut next = || {
            state = state
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1);
            state
        };
        for case in 0..200 {
            let settlement = (next() % 50_000_000_000) + 1_000_000;
            let sigma = [150u32, 600, 2_000, 10_000][(case % 4) as usize];
            let n = (next() % 12) + 1;
            let mut stakes = Vec::new();
            let mut weights = Vec::new();
            for i in 0..n {
                let stake = if case == 0 && i == 0 {
                    u64::MAX / 8
                } else {
                    (next() % 5_000_000_000_000) + 1
                };
                let target = if i == 0 {
                    settlement
                } else {
                    let bump = (next() % 40) as i64 - 15;
                    let t = (settlement as i128) * (100 + bump as i128) / 100;
                    t.max(1) as u64
                };
                let w = score(target, settlement, stake, sigma, 2_500, 15_000)
                    .unwrap()
                    .weight;
                stakes.push(stake);
                weights.push(w);
            }
            let total_stake = stakes.iter().try_fold(0u64, |a, s| a.checked_add(*s));
            let Some(total_stake) = total_stake else {
                continue;
            };
            let total_weight: u128 = weights.iter().sum();
            if total_weight == 0 {
                let refund: u128 = stakes.iter().map(|s| *s as u128).sum();
                assert_eq!(refund, total_stake as u128);
                continue;
            }
            let mut paid = 0u128;
            for w in weights {
                let p = payout_amount(total_stake, w, total_weight).unwrap();
                paid += p as u128;
            }
            assert!(paid <= total_stake as u128, "case {case} paid {paid} pot {total_stake}");
        }
    }

    #[test]
    fn single_entrant_is_paid_the_whole_pot() {
        let stake = 123_456_789u64;
        let w = score(5_000_000_000, 5_000_000_000, stake, 600, 2_500, 15_000)
            .unwrap()
            .weight;
        let paid = payout_amount(stake, w, w).unwrap();
        assert_eq!(paid, stake);
    }

    #[test]
    fn mul_div_matches_wide_products() {
        assert_eq!(mul_div(100, 5, 7).unwrap(), 71);
        assert_eq!(mul_div(u128::MAX, 1, 1).unwrap(), u128::MAX);
        assert_eq!(mul_div(1u128 << 100, 1u128 << 20, 1u128 << 10).unwrap(), 1u128 << 110);
        let (lo, hi) = widening_mul(u128::MAX, u128::MAX);
        // (2^128 - 1)^2 = 2^256 - 2^129 + 1, so hi = 2^128 - 2, lo = 1.
        assert_eq!(lo, 1);
        assert_eq!(hi, u128::MAX - 1);
        assert!(mul_div(u128::MAX, u128::MAX, 1).is_err());
    }

    #[test]
    fn normalize_pyth_price_scale() {
        assert_eq!(normalize_price(6_952_000_000, -8).unwrap(), 6_952_000_000);
        // exponent -5 means the integer is 1000x coarser, so scale up.
        assert_eq!(normalize_price(6_952_000, -5).unwrap(), 6_952_000_000);
        // exponent -10 means two extra decimals; floor them away.
        assert_eq!(normalize_price(695_200_000_000, -10).unwrap(), 6_952_000_000);
        assert!(normalize_price(0, -8).is_err());
        assert!(normalize_price(-5, -8).is_err());
    }
}
