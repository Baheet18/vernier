/**
 * High-level plug-and-play Builder SDK for integrating Vernier precision pools
 * into perp venues, wallets, trading bots, and crypto research posts.
 *
 * Browser-safe and side-effect free (uses only fixed-point math from `./math.ts`
 * and standard SPL / Web3 primitives).
 */

import {
  Connection,
  PublicKey,
  type TransactionInstruction,
} from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  PrecisionPoolClient,
  decodeEntry,
  type EntryAccount,
  type PoolAccount,
} from "./client.ts";
import { PROGRAM_ID, TOKEN_PROGRAM_ID } from "./codec.ts";
import {
  BONUS_ONE_BPS,
  FP,
  payoutAmount,
  price1e8ToUsd,
  score,
  usdToPrice1e8,
} from "./math.ts";

export const DEFAULT_VERNIER_BASE_URL = "https://vernier-solana.vercel.app";
export const USDC_DECIMALS = 6;

const ENTRY_ACCOUNT_DISCRIMINATOR = Uint8Array.from([
  63, 18, 152, 113, 215, 246, 221, 250,
]);

export interface PrepareBuilderEntryParams {
  connection: Connection;
  programId?: PublicKey;
  pool: PublicKey | string;
  userWallet: PublicKey | string;
  targetUsd: number | string;
  stakeUsdc: number | string;
  builderCode: string;
  /** Optional pre-fetched entries for this pool to skip an extra RPC scan. */
  entries?: EntryAccount[];
  /** Optional hypothetical settlement price in USD for simulation (defaults to targetUsd). */
  simulatedSettlementUsd?: number | string;
}

export interface BuilderEntrySimulation {
  simulatedSettlementPrice: bigint;
  simulatedSettlementUsd: number;
  zScore: number;
  inExactZone: boolean;
  bonusMultiplier: number;
  exactZoneLowUsd: number;
  exactZoneHighUsd: number;
  estimatedPayoutBaseUnits: bigint;
  estimatedPayoutUsdc: number;
  estimatedMultiplier: number;
  projectedPotUsdc: number;
}

export interface PreparedBuilderEntry {
  instruction: TransactionInstruction;
  pool: PoolAccount;
  accounts: {
    pool: PublicKey;
    vault: PublicKey;
    entry: PublicKey;
    userWallet: PublicKey;
    userToken: PublicKey;
    usdcMint: PublicKey;
  };
  args: {
    targetPrice: bigint;
    stake: bigint;
    builderCode: string;
  };
  simulation: BuilderEntrySimulation;
}

export interface BuildEmbedUrlParams {
  baseUrl?: string;
  pool: PublicKey | string;
  targetUsd?: number | string;
  stakeUsdc?: number | string;
  builderCode?: string;
  source?: string;
}

/**
 * Pure local distribution simulation matching the on-chain `crates/precision-math`
 * fixed-point scoring rules. Defaults to simulating settlement landing on `targetPrice`.
 */
export function simulateBuilderEntry(
  pool: PoolAccount,
  entries: EntryAccount[],
  targetPrice: bigint,
  stake: bigint,
  simulatedSettlementPrice: bigint = targetPrice,
  userWallet?: PublicKey,
): BuilderEntrySimulation {
  const targetUsd = Number(price1e8ToUsd(targetPrice));
  const sigma = pool.sigmaBps / 10_000;
  const band = (pool.exactBandBps / 10_000) * sigma;
  const exactZoneLowUsd = targetUsd * Math.exp(-band);
  const exactZoneHighUsd = targetUsd * Math.exp(band);

  const myScore = score(
    targetPrice,
    simulatedSettlementPrice,
    stake,
    pool.sigmaBps,
    pool.exactBandBps,
    pool.bonusMultiplierBps,
  );

  let othersWeight = 0n;
  for (const entry of entries) {
    if (userWallet && entry.user.equals(userWallet)) continue;
    const entryScore = score(
      entry.targetPrice,
      simulatedSettlementPrice,
      entry.stake,
      pool.sigmaBps,
      pool.exactBandBps,
      pool.bonusMultiplierBps,
    );
    othersWeight += entryScore.weight;
  }

  const totalStake = pool.totalStake + stake;
  const totalWeight = othersWeight + myScore.weight;
  const estimatedPayoutBaseUnits =
    totalWeight > 0n
      ? payoutAmount(totalStake, myScore.weight, totalWeight)
      : stake;

  const estimatedPayoutUsdc = Number(estimatedPayoutBaseUnits) / 10 ** USDC_DECIMALS;
  const estimatedMultiplier =
    stake > 0n ? Number(estimatedPayoutBaseUnits) / Number(stake) : 1;

  return {
    simulatedSettlementPrice,
    simulatedSettlementUsd: Number(price1e8ToUsd(simulatedSettlementPrice)),
    zScore: Number(myScore.zFp) / Number(FP),
    inExactZone: myScore.bonusBps > BONUS_ONE_BPS,
    bonusMultiplier: myScore.bonusBps / BONUS_ONE_BPS,
    exactZoneLowUsd,
    exactZoneHighUsd,
    estimatedPayoutBaseUnits,
    estimatedPayoutUsdc,
    estimatedMultiplier,
    projectedPotUsdc: Number(totalStake) / 10 ** USDC_DECIMALS,
  };
}

/**
 * One-call builder helper:
 * 1. Fetches the on-chain pool state (and existing entries for payout simulation).
 * 2. Derives the pool `vault` PDA, `entry` PDA, and the user's USDC ATA (`userToken`).
 * 3. Runs local fixed-point payout simulation.
 * 4. Returns a ready-to-sign `enter_pool` `TransactionInstruction` tagged with `builderCode`.
 */
export async function prepareBuilderEntry(
  params: PrepareBuilderEntryParams,
): Promise<PreparedBuilderEntry> {
  const programId = params.programId ?? PROGRAM_ID;
  const poolKey = toPublicKey(params.pool);
  const userWallet = toPublicKey(params.userWallet);
  const builderCode = sanitizeBuilderCode(params.builderCode);

  const targetPrice = usdToPrice1e8(normalizeDecimal(params.targetUsd, "targetUsd"));
  const stake = usdcToBaseUnits(params.stakeUsdc);
  if (targetPrice <= 0n) throw new Error("targetUsd must be greater than zero");
  if (stake <= 0n) throw new Error("stakeUsdc must be greater than zero");

  const client = new PrecisionPoolClient(params.connection, programId);
  const poolAccount = await client.fetchPool(poolKey);
  const vault = client.vaultAddress(poolKey);
  const entry = client.entryAddress(poolKey, userWallet);
  const userToken = getAssociatedTokenAddressSync(
    poolAccount.usdcMint,
    userWallet,
    false,
    TOKEN_PROGRAM_ID,
  );

  const entries =
    params.entries ?? (await fetchPoolEntriesSafe(params.connection, programId, poolKey));

  const simulatedSettlementPrice =
    params.simulatedSettlementUsd !== undefined
      ? usdToPrice1e8(normalizeDecimal(params.simulatedSettlementUsd, "simulatedSettlementUsd"))
      : targetPrice;

  const simulation = simulateBuilderEntry(
    poolAccount,
    entries,
    targetPrice,
    stake,
    simulatedSettlementPrice,
    userWallet,
  );

  const instruction = client.enterPoolIx(userWallet, poolKey, userToken, vault, {
    targetPrice,
    stake,
    builderCode,
  });

  return {
    instruction,
    pool: poolAccount,
    accounts: {
      pool: poolKey,
      vault,
      entry,
      userWallet,
      userToken,
      usdcMint: poolAccount.usdcMint,
    },
    args: {
      targetPrice,
      stake,
      builderCode,
    },
    simulation,
  };
}

/**
 * Generates a pre-filled embeddable Vernier pool URL for blogs, newsletters,
 * wallets, and perp venue order tickets.
 */
export function buildEmbedUrl(params: BuildEmbedUrlParams): string {
  const poolAddress =
    typeof params.pool === "string" ? params.pool.trim() : params.pool.toBase58();
  const base =
    params.baseUrl === undefined
      ? DEFAULT_VERNIER_BASE_URL
      : params.baseUrl.replace(/\/+$/, "");

  const qs = new URLSearchParams();
  if (params.targetUsd !== undefined && String(params.targetUsd).trim() !== "") {
    const num = Number(params.targetUsd);
    qs.set("target", Number.isFinite(num) ? num.toFixed(2) : String(params.targetUsd).trim());
  }
  if (params.stakeUsdc !== undefined && String(params.stakeUsdc).trim() !== "") {
    qs.set("stake", String(params.stakeUsdc).trim());
  }
  if (params.builderCode && params.builderCode.trim().length > 0) {
    qs.set("builderCode", sanitizeBuilderCode(params.builderCode));
  }
  if (params.source && params.source.trim().length > 0) {
    qs.set("source", params.source.trim());
  }

  const query = qs.toString();
  return `${base}/markets/${poolAddress}${query ? `?${query}` : ""}`;
}

async function fetchPoolEntriesSafe(
  connection: Connection,
  programId: PublicKey,
  poolKey: PublicKey,
): Promise<EntryAccount[]> {
  if (typeof connection.getProgramAccounts !== "function") return [];
  try {
    const accounts = await connection.getProgramAccounts(programId, {
      filters: [{ memcmp: { offset: 8, bytes: poolKey.toBase58() } }],
    });
    const decoded: EntryAccount[] = [];
    for (const { pubkey, account } of accounts) {
      const data = Buffer.from(account.data);
      if (!hasEntryDiscriminator(data)) continue;
      try {
        decoded.push(decodeEntry(pubkey, data));
      } catch {
        // Ignore malformed entry accounts
      }
    }
    return decoded;
  } catch {
    return [];
  }
}

function hasEntryDiscriminator(data: Buffer): boolean {
  if (data.length < ENTRY_ACCOUNT_DISCRIMINATOR.length) return false;
  for (let i = 0; i < ENTRY_ACCOUNT_DISCRIMINATOR.length; i += 1) {
    if (data[i] !== ENTRY_ACCOUNT_DISCRIMINATOR[i]) return false;
  }
  return true;
}

function toPublicKey(value: PublicKey | string): PublicKey {
  return typeof value === "string" ? new PublicKey(value) : value;
}

function sanitizeBuilderCode(code: string): string {
  return code.trim().slice(0, 16) || "DIRECT";
}

function normalizeDecimal(value: number | string, field: string): string {
  const raw = typeof value === "number" ? value.toString() : value.trim();
  if (!/^\d+(\.\d+)?$/.test(raw)) {
    throw new Error(`${field} must be a positive decimal number: ${value}`);
  }
  return raw;
}

function usdcToBaseUnits(value: number | string): bigint {
  const normalized = normalizeDecimal(value, "stakeUsdc");
  const [whole, frac = ""] = normalized.split(".");
  const padded = `${frac}000000`.slice(0, USDC_DECIMALS);
  return BigInt(whole) * 1_000_000n + BigInt(padded);
}
