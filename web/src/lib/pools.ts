import bs58 from "bs58";
import { Connection, PublicKey } from "@solana/web3.js";
import {
  decodeEntry,
  decodePool,
  type EntryAccount,
  type PoolAccount,
} from "@sdk/client.ts";
import {
  PROGRAM_ID,
  REFUND_GRACE_SECS,
  SETTLEMENT_WINDOW_SECS,
} from "@sdk/codec.ts";
import { AlreadyEnteredError } from "@sdk/errors.ts";
import { FP, payoutAmount, price1e8ToUsd, score } from "@sdk/math.ts";

const POOL_DISCRIMINATOR = bs58.encode(
  Uint8Array.from([241, 154, 109, 4, 17, 177, 109, 188]),
);
const ENTRY_DISCRIMINATOR = bs58.encode(
  Uint8Array.from([63, 18, 152, 113, 215, 246, 221, 250]),
);

export type PoolPhase =
  | "open"
  | "locked"
  | "settling"
  | "awaiting_refund"
  | "refund_ready"
  | "settled_scoring"
  | "settled"
  | "refund_open";

export interface EntrySettlementMetrics {
  zFp: bigint;
  zNumber: number;
  expNegFp: bigint;
  closenessPct: number;
  inExactBand: boolean;
  bonusBps: number;
  weight: bigint;
  sharePct: number;
  payoutBaseUnits: bigint;
  isRefund: boolean;
}

export interface SignalBucket {
  minPrice: number;
  maxPrice: number;
  midPrice: number;
  totalStakeBaseUnits: bigint;
  entryCount: number;
  shareOfPot: number;
}

export interface PoolSignalSummary {
  weightedMeanUsd: number | null;
  weightedMedianUsd: number | null;
  minTargetUsd: number | null;
  maxTargetUsd: number | null;
  totalStakeBaseUnits: bigint;
  buckets: SignalBucket[];
}

export async function fetchAllPools(connection: Connection): Promise<PoolAccount[]> {
  const accounts = await connection.getProgramAccounts(PROGRAM_ID, {
    filters: [{ memcmp: { offset: 0, bytes: POOL_DISCRIMINATOR } }],
  });
  const pools: PoolAccount[] = [];
  for (const { pubkey, account } of accounts) {
    try {
      pools.push(decodePool(pubkey, Buffer.from(account.data)));
    } catch {
      // Ignore malformed accounts if any
    }
  }
  const nowSecs = Math.floor(Date.now() / 1000);
  return pools.sort((a, b) => {
    const rank = (p: PoolAccount) => {
      const phase = getPoolPhase(p, nowSecs);
      if (phase === "open") return 0;
      if (phase === "locked" || phase === "settling") return 1;
      if (phase === "settled_scoring" || phase === "settled") return 2;
      if (phase === "refund_open" || phase === "refund_ready" || phase === "awaiting_refund") return 3;
      return 4;
    };
    const diff = rank(a) - rank(b);
    if (diff !== 0) return diff;
    // Within same status, prefer pools with entries, then newest poolId
    if (b.entryCount !== a.entryCount) return b.entryCount - a.entryCount;
    return Number(b.settleTs - a.settleTs);
  });
}

export async function fetchPoolByAddress(
  connection: Connection,
  address: string,
): Promise<PoolAccount | null> {
  const pubkey = new PublicKey(address);
  const info = await connection.getAccountInfo(pubkey);
  if (!info) return null;
  return decodePool(pubkey, Buffer.from(info.data));
}

export async function fetchPoolEntries(
  connection: Connection,
  poolAddress: PublicKey,
): Promise<EntryAccount[]> {
  const accounts = await connection.getProgramAccounts(PROGRAM_ID, {
    filters: [
      { memcmp: { offset: 0, bytes: ENTRY_DISCRIMINATOR } },
      { memcmp: { offset: 8, bytes: poolAddress.toBase58() } },
    ],
  });
  const entries: EntryAccount[] = [];
  for (const { pubkey, account } of accounts) {
    try {
      entries.push(decodeEntry(pubkey, Buffer.from(account.data)));
    } catch {
      // Ignore malformed entries
    }
  }
  return entries.sort((a, b) => {
    if (b.stake !== a.stake) return b.stake > a.stake ? 1 : -1;
    return a.user.toBase58().localeCompare(b.user.toBase58());
  });
}

export async function fetchAllEntries(connection: Connection): Promise<EntryAccount[]> {
  const accounts = await connection.getProgramAccounts(PROGRAM_ID, {
    filters: [{ memcmp: { offset: 0, bytes: ENTRY_DISCRIMINATOR } }],
  });
  const entries: EntryAccount[] = [];
  for (const { pubkey, account } of accounts) {
    try {
      entries.push(decodeEntry(pubkey, Buffer.from(account.data)));
    } catch {
      // Ignore malformed entries
    }
  }
  return entries;
}

export function getPoolPhase(pool: PoolAccount, nowSecs: number): PoolPhase {
  if (pool.refundEnabled) return "refund_open";
  if (pool.isSettled) {
    return pool.scoredCount < pool.entryCount ? "settled_scoring" : "settled";
  }
  const lock = Number(pool.lockTs);
  const settle = Number(pool.settleTs);
  if (nowSecs < lock) return "open";
  if (nowSecs < settle) return "locked";
  if (nowSecs <= settle + SETTLEMENT_WINDOW_SECS) return "settling";
  if (nowSecs < settle + REFUND_GRACE_SECS) return "awaiting_refund";
  return "refund_ready";
}

export function getPoolPhaseLabel(phase: PoolPhase): string {
  switch (phase) {
    case "open":
      return "Open for entries";
    case "locked":
      return "Locked";
    case "settling":
      return "Settlement window";
    case "awaiting_refund":
      return "Missed window";
    case "refund_ready":
      return "Refund available";
    case "settled_scoring":
      return "Settled (scoring)";
    case "settled":
      return "Settled";
    case "refund_open":
      return "Refund open";
  }
}

export function getPoolKindLabel(pool: PoolAccount): string {
  const gap = Number(pool.settleTs - pool.lockTs);
  if (gap >= 12 * 3600) return "Weekly pool";
  if (gap <= 600) return "3-minute demo";
  return "Custom pool";
}

export function computeEntrySettlementMetrics(
  pool: PoolAccount,
  entry: EntryAccount,
  allEntries: EntryAccount[],
): EntrySettlementMetrics | null {
  if (pool.refundEnabled) {
    return {
      zFp: 0n,
      zNumber: 0,
      expNegFp: 0n,
      closenessPct: 0,
      inExactBand: false,
      bonusBps: 10_000,
      weight: 0n,
      sharePct: 0,
      payoutBaseUnits: entry.stake,
      isRefund: true,
    };
  }
  if (!pool.isSettled || pool.settledPrice <= 0n) return null;

  const scored = score(
    entry.targetPrice,
    pool.settledPrice,
    entry.stake,
    pool.sigmaBps,
    pool.exactBandBps,
    pool.bonusMultiplierBps,
  );

  // Use on-chain totalWeight when every entry is scored; otherwise mirror across all entries
  let totalWeight = pool.totalWeight;
  if (pool.scoredCount < pool.entryCount) {
    totalWeight = allEntries.reduce((acc, item) => {
      const s = score(
        item.targetPrice,
        pool.settledPrice,
        item.stake,
        pool.sigmaBps,
        pool.exactBandBps,
        pool.bonusMultiplierBps,
      );
      return acc + s.weight;
    }, 0n);
  }

  const effectiveWeight = entry.isScored ? entry.weight : scored.weight;
  const isZeroWeightRefund = totalWeight === 0n;
  const payoutBaseUnits = isZeroWeightRefund
    ? entry.stake
    : payoutAmount(pool.totalStake, effectiveWeight, totalWeight);

  const sharePct =
    totalWeight > 0n
      ? (Number((effectiveWeight * 10_000n) / totalWeight) / 100)
      : 0;

  return {
    zFp: scored.zFp,
    zNumber: Number(scored.zFp) / Number(FP),
    expNegFp: scored.expNegFp,
    closenessPct: (Number(scored.expNegFp) / Number(FP)) * 100,
    inExactBand: scored.bonusBps > 10_000,
    bonusBps: scored.bonusBps,
    weight: effectiveWeight,
    sharePct,
    payoutBaseUnits,
    isRefund: isZeroWeightRefund,
  };
}

export function computePoolSignal(entries: EntryAccount[], bucketCount = 10): PoolSignalSummary {
  if (entries.length === 0) {
    return {
      weightedMeanUsd: null,
      weightedMedianUsd: null,
      minTargetUsd: null,
      maxTargetUsd: null,
      totalStakeBaseUnits: 0n,
      buckets: [],
    };
  }

  const points = entries.map((e) => ({
    price: Number(price1e8ToUsd(e.targetPrice)),
    stake: e.stake,
  }));

  const totalStake = points.reduce((sum, p) => sum + p.stake, 0n);
  const weightedSum = points.reduce((sum, p) => sum + p.price * Number(p.stake), 0);
  const weightedMeanUsd = totalStake > 0n ? weightedSum / Number(totalStake) : points[0]!.price;

  const sorted = [...points].sort((a, b) => a.price - b.price);
  const minTargetUsd = sorted[0]!.price;
  const maxTargetUsd = sorted[sorted.length - 1]!.price;

  // Stake-weighted median
  const halfStake = totalStake / 2n;
  let running = 0n;
  let weightedMedianUsd = weightedMeanUsd;
  for (const p of sorted) {
    running += p.stake;
    if (running >= halfStake) {
      weightedMedianUsd = p.price;
      break;
    }
  }

  // Build clean distribution buckets
  const span = maxTargetUsd - minTargetUsd;
  if (span < 0.01) {
    return {
      weightedMeanUsd,
      weightedMedianUsd,
      minTargetUsd,
      maxTargetUsd,
      totalStakeBaseUnits: totalStake,
      buckets: [
        {
          minPrice: minTargetUsd,
          maxPrice: maxTargetUsd,
          midPrice: minTargetUsd,
          totalStakeBaseUnits: totalStake,
          entryCount: points.length,
          shareOfPot: 100,
        },
      ],
    };
  }

  const bins = Math.min(bucketCount, Math.max(5, points.length + 2));
  const step = span / bins;
  const buckets: SignalBucket[] = Array.from({ length: bins }, (_, idx) => {
    const lo = minTargetUsd + idx * step;
    const hi = idx === bins - 1 ? maxTargetUsd : lo + step;
    return {
      minPrice: lo,
      maxPrice: hi,
      midPrice: (lo + hi) / 2,
      totalStakeBaseUnits: 0n,
      entryCount: 0,
      shareOfPot: 0,
    };
  });

  for (const p of points) {
    const rawIdx = Math.floor((p.price - minTargetUsd) / step);
    const idx = Math.min(bins - 1, Math.max(0, rawIdx));
    buckets[idx]!.totalStakeBaseUnits += p.stake;
    buckets[idx]!.entryCount += 1;
  }

  for (const b of buckets) {
    b.shareOfPot =
      totalStake > 0n ? (Number(b.totalStakeBaseUnits) / Number(totalStake)) * 100 : 0;
  }

  return {
    weightedMeanUsd,
    weightedMedianUsd,
    minTargetUsd,
    maxTargetUsd,
    totalStakeBaseUnits: totalStake,
    buckets,
  };
}

const ANCHOR_ERROR_MESSAGES: Record<number, string> = {
  6000: "Lock timestamp must be in the future.",
  6001: "Settlement must be at least 60 seconds after the lock.",
  6006: "The entry window for this pool has closed.",
  6007: "This pool is no longer taking entries.",
  6008: "Stake must be greater than zero.",
  6009: "Target price must be greater than zero.",
  6010: "Adding this stake would overflow the pool pot.",
  6011: "You already have an entry in this pool",
  6012: "This pool is already settled.",
  6013: "Refunds are open, so this pool can no longer be settled.",
  6019: "This pool is not settled yet.",
  6020: "This entry has already been scored.",
  6021: "Scoring is not open for this pool.",
  6023: "Not every entry has been scored yet. Score remaining entries first.",
  6024: "This entry has not been scored yet.",
  6025: "This entry has already been claimed.",
  6026: "Only the wallet that entered can claim.",
  6028: "Refunds are not open yet. Wait five minutes past settlement.",
  6029: "Refunds are already open for this pool.",
  6032: "Your test USDC token account does not match this pool's mint.",
};

export function formatProtocolError(error: unknown): string {
  if (error instanceof AlreadyEnteredError) {
    return error.message;
  }
  const text = error instanceof Error ? error.message : String(error);
  if (/already in use|already initialized|You already have an entry in this pool/i.test(text)) {
    return "You already have an entry in this pool";
  }
  if (/User rejected|rejected the request|cancelled/i.test(text)) {
    return "Transaction was cancelled in your wallet.";
  }
  if (/Blockhash not found|expired|timed out/i.test(text)) {
    return `Transaction did not confirm in time (${text.slice(0, 90)}). Ensure your wallet is on Solana Devnet and retry.`;
  }
  if (/Attempt to debit an account|insufficient funds|insufficient lamports|0x1\b/i.test(text)) {
    return "Insufficient devnet SOL or test USDC balance. Switch your wallet to Solana Devnet and top up at faucet.solana.com.";
  }
  const hexMatch = text.match(/custom program error:\s*0x([0-9a-fA-F]+)/);
  if (hexMatch) {
    const code = parseInt(hexMatch[1]!, 16);
    if (ANCHOR_ERROR_MESSAGES[code]) {
      return ANCHOR_ERROR_MESSAGES[code]!;
    }
  }
  return text.length > 220 ? `${text.slice(0, 220)}...` : text;
}
