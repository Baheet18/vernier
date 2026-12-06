import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  MINT_SIZE,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountInstruction,
  createInitializeMint2Instruction,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
  getMinimumBalanceForRentExemptMint,
} from "@solana/spl-token";
import type { WalletContextState } from "@solana/wallet-adapter-react";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import {
  PrecisionPoolClient,
  type EntryAccount,
  type PoolAccount,
} from "@sdk/client.ts";
import { SOL_USD_FEED_ID } from "@sdk/codec.ts";
import { AlreadyEnteredError } from "@sdk/errors.ts";
import { TEST_USDC_DECIMALS } from "./config";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Broadcasts a signed raw transaction and confirms it using HTTP status polling
 * with periodic rebroadcasts, avoiding flaky browser WebSockets on public devnet RPC.
 */
export async function sendAndConfirmRawTransaction(
  connection: Connection,
  rawTx: Uint8Array | Buffer,
  lastValidBlockHeight: number,
): Promise<string> {
  let signature: string;
  try {
    signature = await connection.sendRawTransaction(rawTx, {
      skipPreflight: false,
      preflightCommitment: "processed",
      maxRetries: 0,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Public devnet RPC nodes can momentarily lag behind each other on blockhash propagation.
    if (/Blockhash not found/i.test(msg)) {
      await sleep(1_500);
      signature = await connection.sendRawTransaction(rawTx, {
        skipPreflight: true,
        maxRetries: 0,
      });
    } else {
      throw err;
    }
  }

  const startedAt = Date.now();
  const maxDurationMs = 75_000;
  let tick = 0;

  while (Date.now() - startedAt < maxDurationMs) {
    tick += 1;
    await sleep(1_500);

    const statusResp = await connection.getSignatureStatuses([signature], {
      searchTransactionHistory: true,
    });
    const status = statusResp.value[0];
    if (status) {
      if (status.err) {
        throw new Error(`Transaction failed on chain: ${JSON.stringify(status.err)}`);
      }
      if (
        status.confirmationStatus === "confirmed" ||
        status.confirmationStatus === "finalized"
      ) {
        return signature;
      }
    }

    // Rebroadcast every ~3 seconds in case a public devnet validator dropped the packet
    if (tick % 2 === 0) {
      connection
        .sendRawTransaction(rawTx, { skipPreflight: true, maxRetries: 0 })
        .catch(() => {
          // Ignore duplicate / already-processed resend errors
        });
    }

    // Check block height every ~4.5 seconds
    if (tick % 3 === 0) {
      try {
        const currentHeight = await connection.getBlockHeight("confirmed");
        if (currentHeight > lastValidBlockHeight + 8) {
          // One final status check before giving up
          const finalCheck = await connection.getSignatureStatuses([signature], {
            searchTransactionHistory: true,
          });
          const finalStatus = finalCheck.value[0];
          if (
            finalStatus &&
            !finalStatus.err &&
            (finalStatus.confirmationStatus === "confirmed" ||
              finalStatus.confirmationStatus === "finalized")
          ) {
            return signature;
          }
          throw new Error(
            `Transaction expired before confirmation (sig ${signature.slice(0, 8)}...).`,
          );
        }
      } catch (err) {
        if (err instanceof Error && err.message.includes("Transaction expired")) {
          throw err;
        }
      }
    }
  }

  throw new Error(
    `Transaction timed out awaiting confirmation (sig ${signature.slice(0, 8)}...).`,
  );
}

async function signSendAndConfirm(
  connection: Connection,
  wallet: WalletContextState,
  instructions: Transaction["instructions"],
  extraSigners: Keypair[] = [],
): Promise<string> {
  if (!wallet.publicKey || (!wallet.signTransaction && !wallet.sendTransaction)) {
    throw new Error("Connect Phantom or Solflare on Solana Devnet first.");
  }

  const tx = new Transaction();
  // Modest priority fee (~0.000002 SOL) helps public devnet leaders land transactions reliably
  tx.add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 10_000 }));
  for (const ix of instructions) tx.add(ix);

  // Use "finalized" blockhash so every load-balanced node behind api.devnet.solana.com
  // already knows this blockhash (prevents "Blockhash not found" on preflight).
  const latest = await connection.getLatestBlockhash("finalized");
  tx.recentBlockhash = latest.blockhash;
  tx.feePayer = wallet.publicKey;

  if (wallet.signTransaction) {
    // Let Phantom/Solflare sign first (in case the wallet injects compute-budget ixs),
    // then apply any local ephemeral keypair signatures (such as mintKeypair).
    const signedTx = await wallet.signTransaction(tx);
    if (extraSigners.length > 0) {
      signedTx.partialSign(...extraSigners);
    }
    return sendAndConfirmRawTransaction(
      connection,
      signedTx.serialize(),
      latest.lastValidBlockHeight,
    );
  }

  const signature = await wallet.sendTransaction!(tx, connection, {
    signers: extraSigners,
    preflightCommitment: "confirmed",
  });

  // Poll via HTTP instead of relying on browser WebSockets
  const startedAt = Date.now();
  while (Date.now() - startedAt < 75_000) {
    await sleep(1_500);
    const statusResp = await connection.getSignatureStatuses([signature], {
      searchTransactionHistory: true,
    });
    const status = statusResp.value[0];
    if (status) {
      if (status.err) {
        throw new Error(`Transaction failed on chain: ${JSON.stringify(status.err)}`);
      }
      if (
        status.confirmationStatus === "confirmed" ||
        status.confirmationStatus === "finalized"
      ) {
        return signature;
      }
    }
  }
  throw new Error(`Transaction timed out awaiting confirmation (sig ${signature.slice(0, 8)}...).`);
}

export async function fetchWalletBalances(
  connection: Connection,
  walletPubkey: PublicKey,
  mintAddress: PublicKey,
): Promise<{ sol: number; testUsdcBaseUnits: bigint; hasAta: boolean }> {
  const [lamports, ata] = await Promise.all([
    connection.getBalance(walletPubkey, "confirmed"),
    Promise.resolve(
      getAssociatedTokenAddressSync(
        mintAddress,
        walletPubkey,
        false,
        TOKEN_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      ),
    ),
  ]);

  let testUsdcBaseUnits = 0n;
  let hasAta = false;
  try {
    const tokenBalance = await connection.getTokenAccountBalance(ata, "confirmed");
    testUsdcBaseUnits = BigInt(tokenBalance.value.amount);
    hasAta = true;
  } catch {
    hasAta = false;
    testUsdcBaseUnits = 0n;
  }

  return {
    sol: lamports / 1e9,
    testUsdcBaseUnits,
    hasAta,
  };
}

export async function enterPoolWithWallet(
  connection: Connection,
  wallet: WalletContextState,
  pool: PoolAccount,
  args: { targetPrice: bigint; stake: bigint; builderCode: string },
): Promise<string> {
  if (!wallet.publicKey) {
    throw new Error("Connect a Solana devnet wallet first.");
  }
  const client = new PrecisionPoolClient(connection);
  const entryPda = client.entryAddress(pool.address, wallet.publicKey);
  const existing = await connection.getAccountInfo(entryPda, "confirmed");
  if (existing && existing.data.length > 0) {
    throw new AlreadyEnteredError();
  }

  const userToken = getAssociatedTokenAddressSync(
    pool.usdcMint,
    wallet.publicKey,
    false,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID,
  );
  const tokenInfo = await connection.getAccountInfo(userToken, "confirmed");
  if (!tokenInfo) {
    throw new Error(
      "You do not have a test USDC token account for this pool yet. Use the test USDC faucet first.",
    );
  }
  const bal = await connection.getTokenAccountBalance(userToken, "confirmed");
  if (BigInt(bal.value.amount) < args.stake) {
    throw new Error(
      "Not enough test USDC in your wallet for this stake. Mint more from the faucet first.",
    );
  }

  const ix = client.enterPoolIx(
    wallet.publicKey,
    pool.address,
    userToken,
    pool.vault,
    args,
  );

  try {
    return await signSendAndConfirm(connection, wallet, [ix]);
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    if (/already in use|already initialized/i.test(text)) {
      throw new AlreadyEnteredError();
    }
    throw error;
  }
}

export async function scoreEntriesWithWallet(
  connection: Connection,
  wallet: WalletContextState,
  pool: PoolAccount,
  entries: EntryAccount[],
): Promise<string[]> {
  if (!wallet.publicKey) {
    throw new Error("Connect a Solana devnet wallet first.");
  }
  const unscored = entries.filter((e) => !e.isScored).map((e) => e.address);
  if (unscored.length === 0) return [];

  const client = new PrecisionPoolClient(connection);
  const batches = client.scoreAllIxs(pool.address, unscored, 8);
  const signatures: string[] = [];

  for (const batch of batches) {
    const signature = await signSendAndConfirm(connection, wallet, batch);
    signatures.push(signature);
  }
  return signatures;
}

export async function claimWithWallet(
  connection: Connection,
  wallet: WalletContextState,
  pool: PoolAccount,
): Promise<string> {
  if (!wallet.publicKey) {
    throw new Error("Connect a Solana devnet wallet first.");
  }
  const client = new PrecisionPoolClient(connection);
  const userToken = getAssociatedTokenAddressSync(
    pool.usdcMint,
    wallet.publicKey,
    false,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID,
  );

  const ixs: Transaction["instructions"] = [];
  const ataInfo = await connection.getAccountInfo(userToken, "confirmed");
  if (!ataInfo) {
    ixs.push(
      createAssociatedTokenAccountInstruction(
        wallet.publicKey,
        userToken,
        wallet.publicKey,
        pool.usdcMint,
        TOKEN_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      ),
    );
  }

  ixs.push(client.claimIx(wallet.publicKey, pool.address, pool.vault, userToken));
  return signSendAndConfirm(connection, wallet, ixs);
}

export async function enableRefundWithWallet(
  connection: Connection,
  wallet: WalletContextState,
  pool: PoolAccount,
): Promise<string> {
  if (!wallet.publicKey) {
    throw new Error("Connect a Solana devnet wallet first.");
  }
  const client = new PrecisionPoolClient(connection);
  return signSendAndConfirm(connection, wallet, [
    client.enableRefundIx(pool.address),
  ]);
}

export async function createSelfDemoPoolWithWallet(
  connection: Connection,
  wallet: WalletContextState,
  options: {
    preset: "demo-3m" | "weekly";
    existingMint?: PublicKey;
  },
): Promise<{ poolAddress: PublicKey; mintAddress: PublicKey; signature: string }> {
  if (!wallet.publicKey) {
    throw new Error("Connect Phantom or Solflare on Solana Devnet first.");
  }

  // Check devnet SOL balance upfront so users get a clear message before wallet popup
  const lamports = await connection.getBalance(wallet.publicKey, "confirmed");
  const solBalance = lamports / 1e9;
  const minRequiredSol = options.existingMint ? 0.006 : 0.01;
  if (solBalance < minRequiredSol) {
    throw new Error(
      `Your wallet has ${solBalance.toFixed(4)} devnet SOL (needs at least ${minRequiredSol} devnet SOL for account rent). Switch your wallet to Solana Devnet and get free devnet SOL at faucet.solana.com.`,
    );
  }

  const client = new PrecisionPoolClient(connection);

  // Use on-chain devnet block time when available so lock_ts is guaranteed to be in the future
  let chainNowSecs = Math.floor(Date.now() / 1000);
  try {
    const slot = await connection.getSlot("confirmed");
    const blockTime = await connection.getBlockTime(slot);
    if (typeof blockTime === "number" && blockTime > 0) {
      chainNowSecs = Math.max(chainNowSecs, blockTime);
    }
  } catch {
    // Fallback to local clock
  }
  const now = BigInt(chainNowSecs);
  const poolId = now * 1000n + BigInt(Math.floor(Math.random() * 999));

  const lockTs =
    options.preset === "demo-3m"
      ? now + 120n
      : now + 6n * 24n * 60n * 60n;
  const settleTs =
    options.preset === "demo-3m"
      ? now + 240n
      : now + 7n * 24n * 60n * 60n;
  const sigmaBps = options.preset === "demo-3m" ? 150 : 600;

  const ixs: Transaction["instructions"] = [];
  const extraSigners: Keypair[] = [];
  let mintAddress = options.existingMint;

  if (!mintAddress) {
    const mintKeypair = Keypair.generate();
    mintAddress = mintKeypair.publicKey;
    extraSigners.push(mintKeypair);

    const rent = await getMinimumBalanceForRentExemptMint(connection);
    const ata = getAssociatedTokenAddressSync(
      mintAddress,
      wallet.publicKey,
      false,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );

    ixs.push(
      SystemProgram.createAccount({
        fromPubkey: wallet.publicKey,
        newAccountPubkey: mintAddress,
        space: MINT_SIZE,
        lamports: rent,
        programId: TOKEN_PROGRAM_ID,
      }),
      createInitializeMint2Instruction(
        mintAddress,
        TEST_USDC_DECIMALS,
        wallet.publicKey,
        null,
        TOKEN_PROGRAM_ID,
      ),
      createAssociatedTokenAccountInstruction(
        wallet.publicKey,
        ata,
        wallet.publicKey,
        mintAddress,
        TOKEN_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      ),
      createMintToInstruction(
        mintAddress,
        ata,
        wallet.publicKey,
        1_000_000_000n, // 1,000 test USDC
        [],
        TOKEN_PROGRAM_ID,
      ),
    );
  }

  ixs.push(
    client.initializePoolIx(wallet.publicKey, mintAddress, {
      poolId,
      lockTs,
      settleTs,
      sigmaBps,
      exactBandBps: 2_500,
      bonusMultiplierBps: 15_000,
      pythFeedId: SOL_USD_FEED_ID,
    }),
  );

  const signature = await signSendAndConfirm(
    connection,
    wallet,
    ixs,
    extraSigners,
  );

  return {
    poolAddress: client.poolAddress(poolId),
    mintAddress,
    signature,
  };
}
