/** Fixed-point mirror of `crates/precision-math`. Divisions floor. */

export const FP = 1_000_000_000_000_000_000n;
export const SCALE = 1_000_000n;
export const BPS_DENOM = 10_000n;
export const PRICE_SCALE = 100_000_000n;
export const BONUS_ONE_BPS = 10_000;

const LN2_FP = 693_147_180_559_945_309n;
const EXP_NEG_1_FP = 367_879_441_171_442_321n;

export interface Score {
  zFp: bigint;
  expNegFp: bigint;
  bonusBps: number;
  weight: bigint;
}

function leadingZerosU128(x: bigint): number {
  if (x === 0n) return 128;
  let bits = 0;
  let n = x;
  while (n > 0n) {
    n >>= 1n;
    bits += 1;
  }
  return 128 - bits;
}

function ln1to2(mFp: bigint): bigint {
  if (mFp <= FP) return 0n;
  const a = ((mFp - FP) * FP) / (mFp + FP);
  if (a === 0n) return 0n;
  const a2 = (a * a) / FP;
  let term = a;
  let sum = a;
  let n = 1n;
  for (let i = 0; i < 48; i += 1) {
    term = (term * a2) / FP;
    n += 2n;
    const add = term / n;
    if (add === 0n) break;
    sum += add;
  }
  return sum * 2n;
}

export function lnFp(x: bigint): bigint {
  if (x <= 0n) throw new Error("ln is only defined for a positive price");
  const shift = leadingZerosU128(x);
  const k = 127 - shift;
  const norm = x << BigInt(shift);
  const top = norm >> 64n;
  const mFp = (top * FP) / (1n << 63n);
  return ln1to2(mFp) + BigInt(k) * LN2_FP;
}

function expNegInt(n: number): bigint {
  let acc = FP;
  for (let i = 0; i < n; i += 1) {
    acc = (acc * EXP_NEG_1_FP) / FP;
    if (acc === 0n) return 0n;
  }
  return acc;
}

function expNegFrac(f: bigint): bigint {
  let term = FP;
  let sum = FP;
  let negative = true;
  for (let k = 1n; k < 48n; k += 1n) {
    term = (term * f) / (FP * k);
    if (term === 0n) break;
    sum = negative ? sum - term : sum + term;
    negative = !negative;
  }
  return sum <= 0n ? 0n : sum;
}

export function expNegFp(zFp: bigint): bigint {
  if (zFp === 0n) return FP;
  const n = zFp / FP;
  const frac = zFp % FP;
  if (n > 80n) return 0n;
  const expN = expNegInt(Number(n));
  if (expN === 0n) return 0n;
  return (expN * expNegFrac(frac)) / FP;
}

export function score(
  targetPrice: bigint,
  settledPrice: bigint,
  stake: bigint,
  sigmaBps: number,
  exactBandBps: number,
  bonusMultiplierBps: number,
): Score {
  if (targetPrice <= 0n || settledPrice <= 0n || stake <= 0n || sigmaBps <= 0) {
    throw new Error("score inputs must be positive");
  }
  const diff = abs(lnFp(targetPrice) - lnFp(settledPrice));
  const zFp = (diff * BPS_DENOM) / BigInt(sigmaBps);
  const bandFp = (BigInt(exactBandBps) * FP) / BPS_DENOM;
  const bonusBps = zFp <= bandFp ? bonusMultiplierBps : BONUS_ONE_BPS;
  const expNeg = expNegFp(zFp);
  return { zFp, expNegFp: expNeg, bonusBps, weight: weightFromParts(stake, expNeg, bonusBps) };
}

export function payoutAmount(totalStake: bigint, weight: bigint, totalWeight: bigint): bigint {
  if (totalWeight === 0n) throw new Error("zero total weight uses the refund path");
  if (weight > totalWeight) throw new Error("weight exceeds the pool");
  return (totalStake * weight) / totalWeight;
}

export function usdToPrice1e8(usd: string): bigint {
  const trimmed = usd.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) throw new Error(`not a USD price: ${usd}`);
  const [whole, frac = ""] = trimmed.split(".");
  const padded = `${frac}00000000`.slice(0, 8);
  return BigInt(whole) * PRICE_SCALE + BigInt(padded);
}

export function price1e8ToUsd(price: bigint): string {
  const whole = price / PRICE_SCALE;
  const frac = (price % PRICE_SCALE).toString().padStart(8, "0").replace(/0+$/, "");
  return frac.length === 0 ? whole.toString() : `${whole}.${frac}`;
}

function weightFromParts(stake: bigint, expNeg: bigint, bonusBps: number): bigint {
  if (expNeg === 0n || bonusBps === 0) return 0n;
  const stakeExp = stake * expNeg;
  const denom = FP * BPS_DENOM;
  const numerFactor = BigInt(bonusBps) * SCALE;
  const q = stakeExp / denom;
  const r = stakeExp % denom;
  return q * numerFactor + (r * numerFactor) / denom;
}

function abs(x: bigint): bigint {
  return x < 0n ? -x : x;
}
