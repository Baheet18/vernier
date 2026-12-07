/**
 * Automated 20-wallet end-to-end Devnet stress-test harness for Vernier.
 *
 * Exercises the full on-chain lifecycle without manual browser clicks:
 *   1. Single-funder setup: generates 20 ephemeral wallets + 1 late probe,
 *      batch-funds 0.005 SOL each, creates ATAs, and distributes 10-50 USD.
 *   2. Creates a fresh 3-minute SOL/USD sprint pool (90s lock, 150s settle)
 *      or attaches to an active open sprint via `--pool <address>`.
 *   3. Submits 20 entries via `prepareBuilderEntry` distributed across exact
 *      (±0.25σ), moderate (±0.5σ..±1.5σ), and outlier (±2.5σ..±4.0σ) bands
 *      tagged with 4 distinct `builderCode` values.
 *   4. Verifies late-entry rejection right after `lock_ts`.
 *   5. Settles via Pyth Hermes (`postUpdateAndSettle`) at `settle_ts` and
 *      scores all 20 entries in compute-safe batches of 8 (`scoreAllIxs`).
 *   6. Claims all 20 payouts, asserts strict vault solvency, prints a full
 *      CLI audit table, and reclaims ATA rent + leftover SOL back to funder.
 *
 * Usage:
 *   PYTH_API_KEY=... npm run test:swarm
 *   PYTH_API_KEY=... npm run test:swarm -- --pool <pool-address>
 *   SOLANA_KEYPAIR=/path/to/id.json HELIUS_RPC_URL=... npm run test:swarm
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  type Signer,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createCloseAccountInstruction,
  createMint,
  createMintToInstruction,
  createTransferInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { prepareBuilderEntry } from "../sdk/builder.ts";
import { PrecisionPoolClient, type PoolAccount } from "../sdk/client.ts";
import { SETTLEMENT_WINDOW_SECS, SOL_USD_FEED_ID } from "../sdk/codec.ts";
import { HermesAuthError } from "../sdk/errors.ts";
import { HermesSettlementClient } from "../sdk/hermes.ts";
import { price1e8ToUsd } from "../sdk/math.ts";
import { suggestPoolEntry } from "../sdk/phoenix.ts";
import { postUpdateAndSettle } from "../sdk/pyth.ts";

const WALLET_COUNT = 20;
const SOL_PER_WALLET_LAMPORTS = Math.round(0.005 * LAMPORTS_PER_SOL);
const USD_DECIMALS = 6;
const USD_UNIT = 1_000_000n;
const SPRINT_SIGMA_BPS = 150;
const SPRINT_EXACT_BAND_BPS = 2_500;
const SPRINT_BONUS_BPS = 15_000;
const SPRINT_LOCK_SECS = 90;
const SPRINT_SETTLE_SECS = 150;

const BUILDER_CODES = [
  "PHOENIX_PLUGIN",
  "JUPITER_WIDGET",
  "RESEARCH_FEED",
  "DIRECT_WEB",
] as const;

type BandKind = "exact" | "moderate" | "outlier";

interface WalletPlan {
  label: string;
  keypair: Keypair;
  band: BandKind;
  zOffset: number;
  stakeUsd: number;
  stakeBaseUnits: bigint;
  builderCode: (typeof BUILDER_CODES)[number];
  targetUsd: number;
  ata: PublicKey;
  entryAddress?: PublicKey;
  enterTx?: string;
  claimTx?: string;
  payoutBaseUnits: bigint;
}

interface CliOptions {
  poolAddress: string | null;
  rpcUrl: string;
}

// 5 exact (±0.25σ), 10 moderate (±0.5σ..±1.5σ), 5 tail outliers (±2.5σ..±4.0σ)
const DISTRIBUTION_PROFILE: ReadonlyArray<{ band: BandKind; zOffset: number; stakeUsd: number }> = [
  // Exact 1.5x weight bonus band (5 wallets)
  { band: "exact", zOffset: 0.0, stakeUsd: 50 },
  { band: "exact", zOffset: -0.1, stakeUsd: 35 },
  { band: "exact", zOffset: 0.12, stakeUsd: 25 },
  { band: "exact", zOffset: -0.2, stakeUsd: 40 },
  { band: "exact", zOffset: 0.22, stakeUsd: 20 },
  // Moderate proximity band (10 wallets)
  { band: "moderate", zOffset: -0.55, stakeUsd: 30 },
  { band: "moderate", zOffset: 0.6, stakeUsd: 25 },
  { band: "moderate", zOffset: -0.75, stakeUsd: 45 },
  { band: "moderate", zOffset: 0.85, stakeUsd: 15 },
  { band: "moderate", zOffset: -0.95, stakeUsd: 20 },
  { band: "moderate", zOffset: 1.05, stakeUsd: 35 },
  { band: "moderate", zOffset: -1.15, stakeUsd: 10 },
  { band: "moderate", zOffset: 1.25, stakeUsd: 40 },
  { band: "moderate", zOffset: -1.35, stakeUsd: 25 },
  { band: "moderate", zOffset: 1.45, stakeUsd: 15 },
  // Tail outliers (5 wallets)
  { band: "outlier", zOffset: -2.6, stakeUsd: 20 },
  { band: "outlier", zOffset: 2.9, stakeUsd: 15 },
  { band: "outlier", zOffset: -3.2, stakeUsd: 30 },
  { band: "outlier", zOffset: 3.6, stakeUsd: 10 },
  { band: "outlier", zOffset: -3.9, stakeUsd: 50 },
];

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const funder = loadFunderKeypair();
  const connection = new Connection(opts.rpcUrl, "confirmed");
  const client = new PrecisionPoolClient(connection);

  const initialFunderSol = await connection.getBalance(funder.publicKey, "confirmed");
  console.log("=== Vernier 20-Wallet Devnet Swarm Test ===");
  console.log(`RPC:    ${redactRpcUrl(opts.rpcUrl)}`);
  console.log(`Funder: ${funder.publicKey.toBase58()} (${(initialFunderSol / LAMPORTS_PER_SOL).toFixed(4)} SOL)`);

  const minRequiredLamports = Math.round(0.2 * LAMPORTS_PER_SOL);
  if (initialFunderSol < minRequiredLamports) {
    throw new Error(
      `Funder wallet needs at least ~0.20 Devnet SOL (currently ${(initialFunderSol / LAMPORTS_PER_SOL).toFixed(4)} SOL). Top up at https://faucet.solana.com`,
    );
  }

  // Generate 20 ephemeral wallets + 1 late-entry probe wallet
  const wallets: WalletPlan[] = DISTRIBUTION_PROFILE.map((spec, idx) => ({
    label: `wallet_${String(idx + 1).padStart(2, "0")}`,
    keypair: Keypair.generate(),
    band: spec.band,
    zOffset: spec.zOffset,
    stakeUsd: spec.stakeUsd,
    stakeBaseUnits: BigInt(spec.stakeUsd) * USD_UNIT,
    builderCode: BUILDER_CODES[idx % BUILDER_CODES.length]!,
    targetUsd: 0,
    ata: PublicKey.default,
    payoutBaseUnits: 0n,
  }));
  const lateProbe = Keypair.generate();
  const allEphemeral = [...wallets.map((w) => w.keypair), lateProbe];

  let mintPubkey: PublicKey | null = null;
  let funderAta: PublicKey | null = null;

  try {
    // 1. Create fresh 3-minute sprint pool or attach via --pool
    let pool: PoolAccount;
    let ownsMint = false;

    if (opts.poolAddress) {
      const targetPoolKey = new PublicKey(opts.poolAddress);
      pool = await client.fetchPool(targetPoolKey);
      mintPubkey = pool.usdcMint;
      const nowSecs = Math.floor(Date.now() / 1000);
      if (nowSecs >= Number(pool.lockTs) - 15) {
        throw new Error(
          `Pool ${pool.address.toBase58()} locks too soon or is already locked (lockTs=${pool.lockTs}, now=${nowSecs}).`,
        );
      }
      console.log(
        `Attached to open pool ${pool.address.toBase58()} (mint=${mintPubkey.toBase58()}, sigma=${pool.sigmaBps}bps)`,
      );
    } else {
      console.log("\n[1/7] Creating 6-decimal demo USD mint and 3-minute SOL/USD sprint pool...");
      mintPubkey = await createMint(
        connection,
        funder,
        funder.publicKey,
        null,
        USD_DECIMALS,
      );
      ownsMint = true;

      const now = BigInt(Math.floor(Date.now() / 1000));
      const poolId = now;
      const lockTs = now + BigInt(SPRINT_LOCK_SECS);
      const settleTs = now + BigInt(SPRINT_SETTLE_SECS);
      const poolPubkey = client.poolAddress(poolId);

      const initSig = await client.send(funder, [
        client.initializePoolIx(funder.publicKey, mintPubkey, {
          poolId,
          lockTs,
          settleTs,
          sigmaBps: SPRINT_SIGMA_BPS,
          exactBandBps: SPRINT_EXACT_BAND_BPS,
          bonusMultiplierBps: SPRINT_BONUS_BPS,
          pythFeedId: SOL_USD_FEED_ID,
        }),
      ]);
      pool = await client.fetchPool(poolPubkey);
      console.log(`  Mint: ${mintPubkey.toBase58()}`);
      console.log(`  Pool: ${pool.address.toBase58()} (lock=${lockTs}, settle=${settleTs})`);
      console.log(`  Init tx: ${explorerTx(initSig)}`);
    }

    // Ensure funder has an ATA (needed for transfers or post-claim USD reclamation)
    funderAta = getAssociatedTokenAddressSync(
      mintPubkey,
      funder.publicKey,
      false,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );
    await client.send(funder, [
      createAssociatedTokenAccountIdempotentInstruction(
        funder.publicKey,
        funderAta,
        funder.publicKey,
        mintPubkey,
        TOKEN_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      ),
    ]);

    // 2. Single-funder batch funding: 0.005 SOL + ATA + demo USD (10-50 USD per wallet)
    console.log(
      `\n[2/7] Batch-funding ${WALLET_COUNT} wallets (+1 late probe) with 0.005 SOL and 10-50 USD each...`,
    );
    const solTransferIxs = allEphemeral.map((kp) =>
      SystemProgram.transfer({
        fromPubkey: funder.publicKey,
        toPubkey: kp.publicKey,
        lamports: SOL_PER_WALLET_LAMPORTS,
      }),
    );
    for (const batch of chunk(solTransferIxs, 10)) {
      await client.send(funder, batch);
    }

    const lateProbeAta = getAssociatedTokenAddressSync(
      mintPubkey,
      lateProbe.publicKey,
      false,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );
    const ataFundingPlan: Array<{ owner: PublicKey; ata: PublicKey; amount: bigint }> = wallets.map(
      (w) => {
        const ata = getAssociatedTokenAddressSync(
          mintPubkey!,
          w.keypair.publicKey,
          false,
          TOKEN_PROGRAM_ID,
          ASSOCIATED_TOKEN_PROGRAM_ID,
        );
        w.ata = ata;
        return { owner: w.keypair.publicKey, ata, amount: w.stakeBaseUnits };
      },
    );
    ataFundingPlan.push({
      owner: lateProbe.publicKey,
      ata: lateProbeAta,
      amount: 10n * USD_UNIT,
    });

    if (!ownsMint) {
      const totalNeeded = ataFundingPlan.reduce((sum, item) => sum + item.amount, 0n);
      const funderBal = (await getAccount(connection, funderAta)).amount;
      if (funderBal < totalNeeded) {
        throw new Error(
          `Funder ATA has ${formatUsd(funderBal)} USD, needs ${formatUsd(totalNeeded)} USD for pool ${pool.address.toBase58()}.`,
        );
      }
    }

    // Pack 4 wallet ATA + mint/transfer pairs per tx to stay well below tx size limits
    for (const batch of chunk(ataFundingPlan, 4)) {
      const ixs: TransactionInstruction[] = [];
      for (const item of batch) {
        ixs.push(
          createAssociatedTokenAccountIdempotentInstruction(
            funder.publicKey,
            item.ata,
            item.owner,
            mintPubkey,
            TOKEN_PROGRAM_ID,
            ASSOCIATED_TOKEN_PROGRAM_ID,
          ),
        );
        if (ownsMint) {
          ixs.push(
            createMintToInstruction(
              mintPubkey,
              item.ata,
              funder.publicKey,
              item.amount,
              [],
              TOKEN_PROGRAM_ID,
            ),
          );
        } else {
          ixs.push(
            createTransferInstruction(
              funderAta,
              item.ata,
              funder.publicKey,
              item.amount,
              [],
              TOKEN_PROGRAM_ID,
            ),
          );
        }
      }
      await client.send(funder, ixs);
    }
    const totalStakedPlanned = wallets.reduce((sum, w) => sum + w.stakeUsd, 0);
    console.log(
      `  Funded ${WALLET_COUNT} wallets (${totalStakedPlanned.toFixed(2)} USD total) + late probe with zero external faucet calls.`,
    );

    // 3. Fetch live SOL mark via Hermes (with graceful Phoenix fallback when PYTH_API_KEY is unset)
    console.log("\n[3/7] Fetching live SOL/USD mark and submitting 20 entries via prepareBuilderEntry...");
    const liveMarkUsd = await fetchLiveSolMarkUsd(pool.pythFeedId.toString("hex"));
    const sigma = pool.sigmaBps / 10_000;
    console.log(`  Live SOL mark: $${liveMarkUsd.toFixed(2)} (sigma=${(sigma * 100).toFixed(2)}%)`);

    for (const w of wallets) {
      w.targetUsd = Number((liveMarkUsd * Math.exp(w.zOffset * sigma)).toFixed(2));
    }

    // Submit entries in controlled waves of 5 concurrent wallets
    await runPoolConcurrent(wallets, 5, async (w) => {
      const prepared = await prepareBuilderEntry({
        connection,
        pool: pool.address,
        userWallet: w.keypair.publicKey,
        targetUsd: w.targetUsd,
        stakeUsdc: w.stakeUsd,
        builderCode: w.builderCode,
        entries: [],
      });
      w.entryAddress = prepared.accounts.entry;
      w.enterTx = await withRetry(
        () => client.send(funder, [prepared.instruction], [w.keypair]),
        `enter ${w.label}`,
      );
    });

    pool = await client.fetchPool(pool.address);
    console.log(
      `  Submitted all ${WALLET_COUNT} entries! On-chain entryCount=${pool.entryCount}, pot=${formatUsd(pool.totalStake)} USD.`,
    );
    assert.ok(
      pool.entryCount >= WALLET_COUNT,
      `Expected at least ${WALLET_COUNT} entries on-chain, got ${pool.entryCount}`,
    );

    // 4. Lock verification: attempt 21st entry right after lock_ts
    console.log("\n[4/7] Waiting for lock_ts to verify late-entry rejection...");
    await waitUntilUnix(Number(pool.lockTs) + 2, "lock window");

    const latePrepared = await prepareBuilderEntry({
      connection,
      pool: pool.address,
      userWallet: lateProbe.publicKey,
      targetUsd: Number(liveMarkUsd.toFixed(2)),
      stakeUsdc: 10,
      builderCode: "LATE_PROBE",
      entries: [],
    });

    let lateRejected = false;
    try {
      await client.send(funder, [latePrepared.instruction], [lateProbe]);
    } catch (err) {
      lateRejected = true;
      const msg = err instanceof Error ? err.message : String(err);
      console.log(`  Late 21st entry rejected on-chain as expected (${msg.slice(0, 120)})`);
    }
    assert.equal(lateRejected, true, "21st entry after lock_ts should have been rejected on-chain");

    // 5. Pyth Hermes settlement at settle_ts
    console.log("\n[5/7] Waiting for settle_ts and settling via Pyth Hermes (postUpdateAndSettle)...");
    await waitUntilUnix(Number(pool.settleTs) + 2, "settlement window");

    const hermes = new HermesSettlementClient();
    const feedHex = pool.pythFeedId.toString("hex");
    let update;
    try {
      update = await hermes.findUpdateInWindow(
        Number(pool.settleTs),
        SETTLEMENT_WINDOW_SECS,
        feedHex,
      );
    } catch (err) {
      if (err instanceof HermesAuthError) {
        throw new Error(
          "PYTH_API_KEY is required for Pyth Hermes settlement (Hermes requires Authorization: Bearer). Re-run with PYTH_API_KEY=... npm run test:swarm",
        );
      }
      throw err;
    }

    console.log(
      `  Hermes update received: price=${update.parsed.price} (expo=${update.parsed.expo}) publishTime=${update.parsed.publishTime}`,
    );
    const settleSigs = await postUpdateAndSettle(connection, funder, update, (priceUpdate) =>
      client.settlePoolIx(pool.address, priceUpdate),
    );
    for (const sig of settleSigs) {
      console.log(`  Settle tx: ${explorerTx(sig)}`);
    }

    pool = await client.fetchPool(pool.address);
    assert.equal(pool.isSettled, true, "Pool must be marked settled on-chain");
    console.log(`  Pool settled at $${price1e8ToUsd(pool.settledPrice)}.`);

    // 6. Batched scoring in chunks of 8 entries
    console.log("\n[6/7] Scoring all 20 entries in compute-safe batches of 8 (scoreAllIxs)...");
    const entryPubkeys = wallets.map((w) => {
      assert.ok(w.entryAddress, `Missing entry address for ${w.label}`);
      return w.entryAddress;
    });
    const scoreBatches = client.scoreAllIxs(pool.address, entryPubkeys, 8);
    console.log(`  Dispatching ${scoreBatches.length} scoring batches (sizes: ${scoreBatches.map((b) => b.length).join(", ")})...`);
    for (let i = 0; i < scoreBatches.length; i += 1) {
      const sig = await withRetry(
        () => client.send(funder, scoreBatches[i]!),
        `score batch ${i + 1}`,
      );
      console.log(`  Score batch ${i + 1}/${scoreBatches.length}: ${explorerTx(sig)}`);
    }

    pool = await client.fetchPool(pool.address);
    console.log(`  Scored on-chain: ${pool.scoredCount}/${pool.entryCount}`);
    assert.ok(
      pool.scoredCount >= WALLET_COUNT,
      `Expected scoredCount >= ${WALLET_COUNT}, got ${pool.scoredCount}`,
    );

    // 7. Claim all 20 payouts and run strict solvency audit
    console.log("\n[7/7] Claiming all 20 payouts and auditing vault solvency...");
    const preClaimVault = (await getAccount(connection, pool.vault)).amount;

    await runPoolConcurrent(wallets, 5, async (w) => {
      const before = (await getAccount(connection, w.ata)).amount;
      const claimIx = client.claimIx(
        w.keypair.publicKey,
        pool.address,
        pool.vault,
        w.ata,
      );
      w.claimTx = await withRetry(
        () => client.send(funder, [claimIx], [w.keypair]),
        `claim ${w.label}`,
      );
      const after = (await getAccount(connection, w.ata)).amount;
      w.payoutBaseUnits = after - before;
    });

    const postClaimVault = (await getAccount(connection, pool.vault)).amount;
    const totalPayouts = wallets.reduce((sum, w) => sum + w.payoutBaseUnits, 0n);

    printAuditTable(wallets, pool, preClaimVault, postClaimVault, totalPayouts);

    assert.ok(
      totalPayouts <= preClaimVault,
      `SOLVENCY VIOLATION: sum(payouts)=${totalPayouts} > preClaimVault=${preClaimVault}`,
    );
    assert.equal(
      preClaimVault - totalPayouts,
      postClaimVault,
      "Vault balance delta must exactly equal sum(payouts)",
    );
    console.log(
      `\nSOLVENCY PASS: sum(payouts) ${formatUsd(totalPayouts)} USD <= vault ${formatUsd(preClaimVault)} USD (rounding dust: ${postClaimVault} base units).`,
    );
  } finally {
    // Reclaim demo USD, close ephemeral ATAs (recover ATA rent), and sweep 100% of leftover SOL
    console.log("\n[Cleanup] Reclaiming demo USD, closing ephemeral ATAs, and sweeping leftover SOL to funder...");
    await reclaimAllResources(
      connection,
      client,
      funder,
      funderAta,
      mintPubkey,
      allEphemeral,
    );
    const finalFunderSol = await connection.getBalance(funder.publicKey, "confirmed");
    const netSolSpent = (initialFunderSol - finalFunderSol) / LAMPORTS_PER_SOL;
    console.log(
      `  Funder final balance: ${(finalFunderSol / LAMPORTS_PER_SOL).toFixed(4)} SOL (net spent incl. non-reclaimable entry PDA rent: ${netSolSpent.toFixed(4)} SOL).`,
    );
  }
}

async function fetchLiveSolMarkUsd(feedHex: string): Promise<number> {
  try {
    const hermes = new HermesSettlementClient();
    const latest = await hermes.latest(feedHex);
    const raw = Number(latest.parsed.price) * 10 ** latest.parsed.expo;
    if (Number.isFinite(raw) && raw > 0) return raw;
  } catch (err) {
    if (err instanceof HermesAuthError) {
      console.log(
        "  Note: Hermes latest() requires PYTH_API_KEY; reading live SOL mark via Phoenix fallback for target generation.",
      );
    }
  }
  const phoenix = await suggestPoolEntry();
  return phoenix.markPriceUsd;
}

async function reclaimAllResources(
  connection: Connection,
  client: PrecisionPoolClient,
  funder: Keypair,
  funderAta: PublicKey | null,
  mintPubkey: PublicKey | null,
  ephemeralWallets: Keypair[],
): Promise<void> {
  // 1. Transfer any remaining demo USD back to funder ATA and close ephemeral ATAs to recover rent
  if (mintPubkey && funderAta) {
    const ataCloseTasks: Array<{ owner: Keypair; ixs: TransactionInstruction[] }> = [];
    for (const kp of ephemeralWallets) {
      const ata = getAssociatedTokenAddressSync(
        mintPubkey,
        kp.publicKey,
        false,
        TOKEN_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      );
      try {
        const acct = await getAccount(connection, ata);
        const ixs: TransactionInstruction[] = [];
        if (acct.amount > 0n) {
          ixs.push(
            createTransferInstruction(
              ata,
              funderAta,
              kp.publicKey,
              acct.amount,
              [],
              TOKEN_PROGRAM_ID,
            ),
          );
        }
        ixs.push(
          createCloseAccountInstruction(
            ata,
            funder.publicKey,
            kp.publicKey,
            [],
            TOKEN_PROGRAM_ID,
          ),
        );
        ataCloseTasks.push({ owner: kp, ixs });
      } catch {
        // ATA never existed or already closed
      }
    }

    for (const batch of chunk(ataCloseTasks, 4)) {
      try {
        const ixs = batch.flatMap((b) => b.ixs);
        const signers: Signer[] = batch.map((b) => b.owner);
        await client.send(funder, ixs, signers);
      } catch {
        // Best-effort cleanup
      }
    }
  }

  // 2. Sweep 100% of remaining lamports back to funder (funder pays tx fee so wallets drain to 0)
  const sweepTasks: Array<{ owner: Keypair; ix: TransactionInstruction }> = [];
  for (const kp of ephemeralWallets) {
    try {
      const balance = await connection.getBalance(kp.publicKey, "confirmed");
      if (balance > 0) {
        sweepTasks.push({
          owner: kp,
          ix: SystemProgram.transfer({
            fromPubkey: kp.publicKey,
            toPubkey: funder.publicKey,
            lamports: balance,
          }),
        });
      }
    } catch {
      // Ignore transient RPC error during cleanup
    }
  }

  for (const batch of chunk(sweepTasks, 6)) {
    try {
      await client.send(
        funder,
        batch.map((b) => b.ix),
        batch.map((b) => b.owner),
      );
    } catch {
      // Best-effort cleanup
    }
  }
}

function printAuditTable(
  wallets: WalletPlan[],
  pool: PoolAccount,
  preClaimVault: bigint,
  postClaimVault: bigint,
  totalPayouts: bigint,
): void {
  console.log(`\n=== Solvency & Payout Audit (Settled: $${price1e8ToUsd(pool.settledPrice)}) ===`);
  const rows = wallets.map((w) => {
    const payoutUsd = Number(w.payoutBaseUnits) / 10 ** USD_DECIMALS;
    const multiplier = w.stakeUsd > 0 ? payoutUsd / w.stakeUsd : 0;
    return {
      wallet: w.label,
      band: w.band,
      targetUsd: `$${w.targetUsd.toFixed(2)}`,
      stakeUsd: `${w.stakeUsd.toFixed(2)} USD`,
      builderCode: w.builderCode,
      payoutUsd: `${payoutUsd.toFixed(2)} USD`,
      multiplier: `${multiplier.toFixed(2)}x`,
    };
  });
  console.table(rows);

  const byBuilder = new Map<string, { count: number; stakeUsd: number; payoutBaseUnits: bigint }>();
  for (const w of wallets) {
    const prev = byBuilder.get(w.builderCode) ?? { count: 0, stakeUsd: 0, payoutBaseUnits: 0n };
    prev.count += 1;
    prev.stakeUsd += w.stakeUsd;
    prev.payoutBaseUnits += w.payoutBaseUnits;
    byBuilder.set(w.builderCode, prev);
  }
  console.log("\nBuilder Attribution Breakdown:");
  for (const [code, stats] of byBuilder) {
    console.log(
      `  ${code.padEnd(16)} entries=${String(stats.count).padEnd(3)} stake=${stats.stakeUsd.toFixed(2)} USD  payouts=${formatUsd(stats.payoutBaseUnits)} USD`,
    );
  }
  console.log(
    `\nVault pre-claim: ${formatUsd(preClaimVault)} USD | Sum(payouts): ${formatUsd(totalPayouts)} USD | Vault post-claim dust: ${postClaimVault} base units`,
  );
}

function parseArgs(argv: string[]): CliOptions {
  let poolAddress: string | null = null;
  let rpcUrl = (
    process.env.HELIUS_RPC_URL ||
    process.env.SOLANA_RPC_URL ||
    "https://api.devnet.solana.com"
  ).replace("mainnet.helius-rpc.com", "devnet.helius-rpc.com");

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--pool" && argv[i + 1]) {
      poolAddress = argv[i + 1]!;
      i += 1;
    } else if (arg?.startsWith("--pool=")) {
      poolAddress = arg.slice("--pool=".length);
    } else if (arg === "--rpc" && argv[i + 1]) {
      rpcUrl = argv[i + 1]!.replace("mainnet.helius-rpc.com", "devnet.helius-rpc.com");
      i += 1;
    } else if (arg?.startsWith("--rpc=")) {
      rpcUrl = arg.slice("--rpc=".length).replace("mainnet.helius-rpc.com", "devnet.helius-rpc.com");
    }
  }
  return { poolAddress, rpcUrl };
}

function loadFunderKeypair(): Keypair {
  const candidates = [
    process.env.SOLANA_KEYPAIR,
    process.env.PAYER_KEYPAIR_PATH,
    path.join(os.homedir(), ".config", "solana", "id.json"),
    path.resolve(new URL("../keypairs/devnet-deployer.json", import.meta.url).pathname),
  ].filter((p): p is string => Boolean(p && p.trim().length > 0));

  for (const filePath of candidates) {
    const resolved = filePath.startsWith("~")
      ? path.join(os.homedir(), filePath.slice(1))
      : filePath;
    if (existsSync(resolved)) {
      const secret = JSON.parse(readFileSync(resolved, "utf8")) as number[];
      return Keypair.fromSecretKey(Uint8Array.from(secret));
    }
  }
  throw new Error(
    `No funded Devnet keypair found. Set SOLANA_KEYPAIR=/path/to/keypair.json or create ~/.config/solana/id.json.`,
  );
}

async function waitUntilUnix(targetUnixSecs: number, label: string): Promise<void> {
  const waitMs = targetUnixSecs * 1000 - Date.now();
  if (waitMs <= 0) return;
  console.log(`  Waiting ${Math.ceil(waitMs / 1000)}s for ${label}...`);
  await new Promise((resolve) => setTimeout(resolve, waitMs));
}

async function runPoolConcurrent<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      await worker(items[idx]!);
    }
  });
  await Promise.all(runners);
}

async function withRetry<T>(fn: () => Promise<T>, label: string, attempts = 3): Promise<T> {
  let lastError: unknown;
  for (let i = 1; i <= attempts; i += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (i < attempts) {
        await new Promise((resolve) => setTimeout(resolve, 1_500 * i));
      }
    }
  }
  throw new Error(`${label} failed after ${attempts} attempts: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

function formatUsd(baseUnits: bigint): string {
  const whole = baseUnits / USD_UNIT;
  const frac = (baseUnits % USD_UNIT).toString().padStart(USD_DECIMALS, "0").slice(0, 2);
  return `${whole}.${frac}`;
}

function explorerTx(sig: string): string {
  return `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
}

function redactRpcUrl(url: string): string {
  return url.replace(/api-key=[^&]+/i, "api-key=***");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("\nSwarm test failed:", error instanceof Error ? error.message : error);
    process.exit(1);
  });
