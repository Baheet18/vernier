/**
 * Server-side devnet settlement and scoring script for any Precision Pool.
 *
 * Keeps PYTH_API_KEY strictly off the frontend.
 * Usage:
 *   PYTH_API_KEY=... npm run settle -- <pool-address>
 */

import { readFileSync } from "node:fs";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { PrecisionPoolClient, decodeEntry } from "../sdk/client.ts";
import { PROGRAM_ID, SETTLEMENT_WINDOW_SECS } from "../sdk/codec.ts";
import { HermesSettlementClient } from "../sdk/hermes.ts";
import { price1e8ToUsd } from "../sdk/math.ts";
import { postUpdateAndSettle } from "../sdk/pyth.ts";

const DEVNET = (
  process.env.HELIUS_RPC_URL ||
  process.env.SOLANA_RPC_URL ||
  "https://api.devnet.solana.com"
).replace("mainnet.helius-rpc.com", "devnet.helius-rpc.com");
const ENTRY_DISC = Buffer.from([63, 18, 152, 113, 215, 246, 221, 250]);

async function main() {
  const poolArg = process.argv[2];
  if (!poolArg) {
    throw new Error("Usage: PYTH_API_KEY=... npm run settle -- <pool-address>");
  }
  if (!process.env.PYTH_API_KEY) {
    throw new Error("PYTH_API_KEY must be set in the server environment to settle via Hermes.");
  }

  const connection = new Connection(DEVNET, "confirmed");
  const payer = loadPayer();
  const client = new PrecisionPoolClient(connection);
  const poolPubkey = new PublicKey(poolArg);

  const pool = await client.fetchPool(poolPubkey);
  console.log(`Pool ${pool.address.toBase58()} (settleTs=${pool.settleTs}, entries=${pool.entryCount})`);

  if (!pool.isSettled) {
    const waitMs = Number(pool.settleTs) * 1000 - Date.now() + 2_000;
    if (waitMs > 0) {
      console.log(`Waiting ${Math.ceil(waitMs / 1000)}s for the settlement window...`);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }

    const hermes = new HermesSettlementClient();
    const feedHex = pool.pythFeedId.toString("hex");
    const update = await hermes.findUpdateInWindow(
      Number(pool.settleTs),
      SETTLEMENT_WINDOW_SECS,
      feedHex,
    );
    console.log(
      `Hermes price ${update.parsed.price} (expo ${update.parsed.expo}) at publish_time ${update.parsed.publishTime}`,
    );

    const settleSigs = await postUpdateAndSettle(connection, payer, update, (priceUpdate) =>
      client.settlePoolIx(poolPubkey, priceUpdate),
    );
    for (const sig of settleSigs) {
      console.log(`Settled: https://explorer.solana.com/tx/${sig}?cluster=devnet`);
    }
  } else {
    console.log(`Pool already settled at $${price1e8ToUsd(pool.settledPrice)}.`);
  }

  // Score any unscored entries
  const rawAccounts = await connection.getProgramAccounts(PROGRAM_ID, {
    filters: [{ memcmp: { offset: 8, bytes: poolPubkey.toBase58() } }],
  });
  const unscored: PublicKey[] = [];
  for (const { pubkey, account } of rawAccounts) {
    if (!account.data.subarray(0, 8).equals(ENTRY_DISC)) continue;
    const entry = decodeEntry(pubkey, account.data);
    if (!entry.isScored) unscored.push(pubkey);
  }

  if (unscored.length > 0) {
    console.log(`Scoring ${unscored.length} entries...`);
    for (const batch of client.scoreAllIxs(poolPubkey, unscored)) {
      const sig = await client.send(payer, batch);
      console.log(`Scored batch: https://explorer.solana.com/tx/${sig}?cluster=devnet`);
    }
  } else {
    console.log("All entries are already scored.");
  }

  const updated = await client.fetchPool(poolPubkey);
  console.log(
    `Done. Settled price: $${price1e8ToUsd(updated.settledPrice)}, scored: ${updated.scoredCount}/${updated.entryCount}.`,
  );
}

function loadPayer(): Keypair {
  const keyPath = process.env.PAYER_KEYPAIR_PATH;
  const file = keyPath
    ? keyPath
    : new URL("../keypairs/devnet-deployer.json", import.meta.url);
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(file, "utf8"))));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
