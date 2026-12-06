/**
 * Devnet harness.
 *
 * Creates a 6-decimal SPL mint labelled in the log as test USDC (it is not
 * Circle USDC), opens a 3-minute demo pool and a weekly SOL pool, and enters
 * three wallets. Settlement runs only when PYTH_API_KEY is set, because Hermes
 * has required a key since 26 August 2026.
 */

import { readFileSync } from "node:fs";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram } from "@solana/web3.js";
import {
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from "@solana/spl-token";
import { PrecisionPoolClient } from "./client.ts";
import { SOL_USD_FEED_ID } from "./codec.ts";
import { HermesAuthError } from "./errors.ts";
import { HermesSettlementClient } from "./hermes.ts";
import { price1e8ToUsd, score, usdToPrice1e8 } from "./math.ts";
import { suggestPoolEntry } from "./phoenix.ts";
import { postUpdateAndSettle } from "./pyth.ts";

const DEVNET = "https://api.devnet.solana.com";
const TEST_USDC_DECIMALS = 6;
const STAKE = 1_000_000n;

async function main() {
  const connection = new Connection(DEVNET, "confirmed");
  const payer = loadPayer();
  console.log(`Payer ${payer.publicKey.toBase58()}`);
  await ensureSol(connection, payer.publicKey);

  const suggestion = await suggestPoolEntry();
  console.log(
    `Phoenix ${suggestion.symbol} mark ${suggestion.markPriceUsd} USD. ${suggestion.reason}`,
  );

  const mint = await createMint(connection, payer, payer.publicKey, null, TEST_USDC_DECIMALS);
  console.log(`Test USDC mint (not real USDC): ${mint.toBase58()}`);
  console.log(explorerAccount(mint.toBase58()));

  const client = new PrecisionPoolClient(connection);
  const now = BigInt(Math.floor(Date.now() / 1000));
  const demoId = now;
  const weeklyId = now + 1n;
  const demoLock = now + 60n;
  const demoSettle = now + 180n;
  const weeklySettle = now + 7n * 24n * 60n * 60n;
  const weeklyLock = weeklySettle - 24n * 60n * 60n;

  const demoPool = client.poolAddress(demoId);
  const weeklyPool = client.poolAddress(weeklyId);
  const demoInit = await client.send(payer, [
    client.initializePoolIx(payer.publicKey, mint, {
      poolId: demoId,
      lockTs: demoLock,
      settleTs: demoSettle,
      sigmaBps: 150,
      exactBandBps: 2_500,
      bonusMultiplierBps: 15_000,
      pythFeedId: SOL_USD_FEED_ID,
    }),
  ]);
  const weeklyInit = await client.send(payer, [
    client.initializePoolIx(payer.publicKey, mint, {
      poolId: weeklyId,
      lockTs: weeklyLock,
      settleTs: weeklySettle,
      sigmaBps: 600,
      exactBandBps: 2_500,
      bonusMultiplierBps: 15_000,
      pythFeedId: SOL_USD_FEED_ID,
    }),
  ]);
  console.log(`Demo pool ${demoPool.toBase58()} lock ${demoLock} settle ${demoSettle}`);
  console.log(`  init ${explorerTx(demoInit)}`);
  console.log(`Weekly pool ${weeklyPool.toBase58()} lock ${weeklyLock} settle ${weeklySettle}`);
  console.log(`  init ${explorerTx(weeklyInit)}`);

  const mark = usdToPrice1e8(suggestion.markPriceUsd.toFixed(2));
  const plans = [
    { name: "exact", target: mark, code: "PHOENIX_PLUGIN" },
    { name: "moderate", target: (mark * 102n) / 100n, code: "DIRECT" },
    { name: "wide", target: (mark * 115n) / 100n, code: "DEMO_WIDE" },
  ];
  const traders = [];
  for (const plan of plans) {
    const trader = Keypair.generate();
    // The program makes the trader pay entry-account rent, so the fee payer tops them up.
    await client.send(payer, [
      SystemProgram.transfer({
        fromPubkey: payer.publicKey,
        toPubkey: trader.publicKey,
        lamports: 2_000_000,
      }),
    ]);
    const token = await getOrCreateAssociatedTokenAccount(connection, payer, mint, trader.publicKey);
    await mintTo(connection, payer, mint, token.address, payer, 10_000_000);
    const signature = await client.enterPool(
      trader,
      demoPool,
      token.address,
      client.vaultAddress(demoPool),
      { targetPrice: plan.target, stake: STAKE, builderCode: plan.code },
      payer,
    );
    traders.push({ ...plan, trader, token: token.address, signature });
    console.log(
      `${plan.name} ${trader.publicKey.toBase58()} target ${price1e8ToUsd(plan.target)} USD code ${plan.code}`,
    );
    console.log(`  enter ${explorerTx(signature)}`);
  }

  const weeklyTrader = traders[0]!;
  const weeklyEnter = await client.enterPool(
    weeklyTrader.trader,
    weeklyPool,
    weeklyTrader.token,
    client.vaultAddress(weeklyPool),
    { targetPrice: mark, stake: STAKE, builderCode: "PHOENIX_PLUGIN" },
    payer,
  );
  console.log(`Weekly entry ${explorerTx(weeklyEnter)}`);

  const hermes = new HermesSettlementClient();
  try {
    await hermes.latest();
  } catch (error) {
    if (error instanceof HermesAuthError) {
      console.log("");
      console.log(error.message);
      console.log("Pools and entries are on devnet. Settlement was not run.");
      console.log(`Program ${explorerAccount(client.programId.toBase58())}`);
      return;
    }
    throw error;
  }

  const waitMs = Number(demoSettle) * 1000 - Date.now() + 2_000;
  if (waitMs > 0) {
    console.log(`Waiting ${Math.ceil(waitMs / 1000)}s for the settlement window.`);
    await sleep(waitMs);
  }
  const update = await hermes.findUpdateInWindow(Number(demoSettle), 30);
  console.log(
    `Hermes publish_time ${update.parsed.publishTime} price ${update.parsed.price} expo ${update.parsed.expo}`,
  );
  const settleSigs = await postUpdateAndSettle(connection, payer, update, (priceUpdate) =>
    client.settlePoolIx(demoPool, priceUpdate),
  );
  for (const signature of settleSigs) console.log(`settle ${explorerTx(signature)}`);

  const entries = traders.map((trader) => client.entryAddress(demoPool, trader.trader.publicKey));
  for (const batch of client.scoreAllIxs(demoPool, entries)) {
    const signature = await client.send(payer, batch);
    console.log(`score ${explorerTx(signature)}`);
  }
  for (const trader of traders) {
    const signature = await client.send(
      payer,
      [client.claimIx(trader.trader.publicKey, demoPool, client.vaultAddress(demoPool), trader.token)],
      [trader.trader],
    );
    trader.signature = signature;
    console.log(`claim ${trader.name} ${explorerTx(signature)}`);
  }

  const pool = await client.fetchPool(demoPool);
  console.log("");
  console.log("Payout table (test USDC base units, 6 decimals)");
  console.log("name        target USD   weight            payout");
  let paid = 0n;
  for (const trader of traders) {
    const entry = await client.fetchEntry(client.entryAddress(demoPool, trader.trader.publicKey));
    if (!entry) throw new Error("missing entry");
    const payout = pool.totalWeight === 0n ? entry.stake : (pool.totalStake * entry.weight) / pool.totalWeight;
    paid += payout;
    const scored = score(entry.targetPrice, pool.settledPrice, entry.stake, pool.sigmaBps, pool.exactBandBps, pool.bonusMultiplierBps);
    console.log(
      `${trader.name.padEnd(11)} ${price1e8ToUsd(entry.targetPrice).padEnd(12)} ${entry.weight.toString().padEnd(17)} ${payout.toString()}  z=${Number(scored.zFp) / 1e18}`,
    );
  }
  console.log(`pot ${pool.totalStake} paid ${paid} dust ${pool.totalStake - paid}`);
  console.log(`settled price ${price1e8ToUsd(pool.settledPrice)} USD publish ${pool.settledPublishTime}`);
}

function loadPayer(): Keypair {
  const file = new URL("../keypairs/devnet-deployer.json", import.meta.url);
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(file, "utf8"))));
}

async function ensureSol(connection: Connection, pubkey: PublicKey) {
  let balance = await connection.getBalance(pubkey);
  for (let attempt = 0; attempt < 6 && balance < 0.2 * LAMPORTS_PER_SOL; attempt += 1) {
    try {
      const signature = await connection.requestAirdrop(pubkey, LAMPORTS_PER_SOL);
      await connection.confirmTransaction(signature, "confirmed");
    } catch (error) {
      console.log(`airdrop attempt ${attempt + 1} failed: ${error instanceof Error ? error.message : error}`);
      await sleep(4_000 * (attempt + 1));
    }
    balance = await connection.getBalance(pubkey);
  }
  if (balance < 0.05 * LAMPORTS_PER_SOL) {
    throw new Error(`Not enough devnet SOL on ${pubkey.toBase58()} after airdrop retries (${balance} lamports).`);
  }
}

function explorerTx(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}

function explorerAccount(address: string): string {
  return `https://explorer.solana.com/address/${address}?cluster=devnet`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
