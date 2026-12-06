import {
  Connection,
  PublicKey,
  Transaction,
  TransactionInstruction,
  type Keypair,
  type Signer,
} from "@solana/web3.js";
import { AlreadyEnteredError } from "./errors.ts";
import {
  PROGRAM_ID,
  SYSTEM_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  encodeBuilderCode,
  entryPda,
  i64Bytes,
  meta,
  poolPda,
  reader,
  sighash,
  u32Bytes,
  u64Bytes,
  vaultPda,
  decodeBuilderCode,
} from "./codec.ts";

export interface PoolAccount {
  address: PublicKey;
  authority: PublicKey;
  poolId: bigint;
  usdcMint: PublicKey;
  vault: PublicKey;
  pythFeedId: Buffer;
  lockTs: bigint;
  settleTs: bigint;
  sigmaBps: number;
  exactBandBps: number;
  bonusMultiplierBps: number;
  feeBps: number;
  entryCount: number;
  scoredCount: number;
  claimedCount: number;
  totalStake: bigint;
  totalWeight: bigint;
  settledPrice: bigint;
  settledPublishTime: bigint;
  isSettled: boolean;
  refundEnabled: boolean;
  bump: number;
  vaultBump: number;
  minLockGapSecs: bigint;
}

export interface EntryAccount {
  address: PublicKey;
  pool: PublicKey;
  user: PublicKey;
  targetPrice: bigint;
  stake: bigint;
  builderCode: string;
  builderCodeRaw: Buffer;
  weight: bigint;
  isScored: boolean;
  isClaimed: boolean;
  bump: number;
}

export interface InitializePoolArgs {
  poolId: bigint;
  lockTs: bigint;
  settleTs: bigint;
  sigmaBps: number;
  exactBandBps: number;
  bonusMultiplierBps: number;
  pythFeedId: Buffer;
}

export interface EnterPoolArgs {
  targetPrice: bigint;
  stake: bigint;
  builderCode: string;
}

const DISC = {
  initializePool: sighash("initialize_pool"),
  enterPool: sighash("enter_pool"),
  settlePool: sighash("settle_pool"),
  scoreEntry: sighash("score_entry"),
  claim: sighash("claim"),
  enableRefund: sighash("enable_refund"),
  sweepDust: sighash("sweep_dust"),
};

export class PrecisionPoolClient {
  constructor(
    readonly connection: Connection,
    readonly programId: PublicKey = PROGRAM_ID,
  ) {}

  poolAddress(poolId: bigint): PublicKey {
    return poolPda(poolId);
  }

  vaultAddress(pool: PublicKey): PublicKey {
    return vaultPda(pool);
  }

  entryAddress(pool: PublicKey, user: PublicKey): PublicKey {
    return entryPda(pool, user);
  }

  initializePoolIx(authority: PublicKey, usdcMint: PublicKey, args: InitializePoolArgs): TransactionInstruction {
    const pool = this.poolAddress(args.poolId);
    const vault = this.vaultAddress(pool);
    const data = Buffer.concat([
      DISC.initializePool,
      Buffer.from(u64Bytes(args.poolId)),
      Buffer.from(i64Bytes(args.lockTs)),
      Buffer.from(i64Bytes(args.settleTs)),
      Buffer.from(u32Bytes(args.sigmaBps)),
      Buffer.from(u32Bytes(args.exactBandBps)),
      Buffer.from(u32Bytes(args.bonusMultiplierBps)),
      args.pythFeedId,
    ]);
    return new TransactionInstruction({
      programId: this.programId,
      data,
      keys: [
        meta(authority, true, true),
        meta(pool, false, true),
        meta(usdcMint, false, false),
        meta(vault, false, true),
        meta(TOKEN_PROGRAM_ID, false, false),
        meta(SYSTEM_PROGRAM_ID, false, false),
      ],
    });
  }

  enterPoolIx(user: PublicKey, pool: PublicKey, userToken: PublicKey, vault: PublicKey, args: EnterPoolArgs): TransactionInstruction {
    const entry = this.entryAddress(pool, user);
    const data = Buffer.concat([
      DISC.enterPool,
      Buffer.from(u64Bytes(args.targetPrice)),
      Buffer.from(u64Bytes(args.stake)),
      encodeBuilderCode(args.builderCode),
    ]);
    return new TransactionInstruction({
      programId: this.programId,
      data,
      keys: [
        meta(user, true, true),
        meta(pool, false, true),
        meta(entry, false, true),
        meta(userToken, false, true),
        meta(vault, false, true),
        meta(TOKEN_PROGRAM_ID, false, false),
        meta(SYSTEM_PROGRAM_ID, false, false),
      ],
    });
  }

  settlePoolIx(pool: PublicKey, priceUpdate: PublicKey): TransactionInstruction {
    return new TransactionInstruction({
      programId: this.programId,
      data: DISC.settlePool,
      keys: [meta(pool, false, true), meta(priceUpdate, false, false)],
    });
  }

  scoreEntryIx(pool: PublicKey, entry: PublicKey): TransactionInstruction {
    return new TransactionInstruction({
      programId: this.programId,
      data: DISC.scoreEntry,
      keys: [meta(pool, false, true), meta(entry, false, true)],
    });
  }

  claimIx(user: PublicKey, pool: PublicKey, vault: PublicKey, userToken: PublicKey): TransactionInstruction {
    return new TransactionInstruction({
      programId: this.programId,
      data: DISC.claim,
      keys: [
        meta(user, true, false),
        meta(pool, false, true),
        meta(this.entryAddress(pool, user), false, true),
        meta(vault, false, true),
        meta(userToken, false, true),
        meta(TOKEN_PROGRAM_ID, false, false),
      ],
    });
  }

  enableRefundIx(pool: PublicKey): TransactionInstruction {
    return new TransactionInstruction({
      programId: this.programId,
      data: DISC.enableRefund,
      keys: [meta(pool, false, true)],
    });
  }

  sweepDustIx(pool: PublicKey, vault: PublicKey, destination: PublicKey): TransactionInstruction {
    return new TransactionInstruction({
      programId: this.programId,
      data: DISC.sweepDust,
      keys: [
        meta(pool, false, true),
        meta(vault, false, true),
        meta(destination, false, true),
        meta(TOKEN_PROGRAM_ID, false, false),
      ],
    });
  }

  /**
   * Refuses a second entry before the transaction is sent, so a UI can show
   * the message instead of a raw program error.
   */
  async enterPool(
    user: Signer,
    pool: PublicKey,
    userToken: PublicKey,
    vault: PublicKey,
    args: EnterPoolArgs,
    feePayer: Signer = user,
  ): Promise<string> {
    const existing = await this.connection.getAccountInfo(this.entryAddress(pool, user.publicKey));
    if (existing && existing.data.length > 0) throw new AlreadyEnteredError();
    try {
      return await this.send(feePayer, [this.enterPoolIx(user.publicKey, pool, userToken, vault, args)], [user]);
    } catch (error) {
      if (isAlreadyInUse(error)) throw new AlreadyEnteredError();
      throw error;
    }
  }

  async send(feePayer: Signer, instructions: TransactionInstruction[], extraSigners: Signer[] = []): Promise<string> {
    const tx = new Transaction().add(...instructions);
    const { blockhash, lastValidBlockHeight } = await this.connection.getLatestBlockhash("confirmed");
    tx.recentBlockhash = blockhash;
    tx.feePayer = feePayer.publicKey;
    const signers = dedupeSigners([feePayer, ...extraSigners]);
    tx.sign(...(signers as Keypair[]));
    const signature = await this.connection.sendRawTransaction(tx.serialize(), { skipPreflight: false });
    await this.connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
    return signature;
  }

  /** Packs score instructions into as few transactions as safely fit. */
  scoreAllIxs(pool: PublicKey, entries: PublicKey[], batchSize = 8): TransactionInstruction[][] {
    const ixs = entries.map((entry) => this.scoreEntryIx(pool, entry));
    const batches: TransactionInstruction[][] = [];
    for (let i = 0; i < ixs.length; i += batchSize) batches.push(ixs.slice(i, i + batchSize));
    return batches;
  }

  async fetchPool(pool: PublicKey): Promise<PoolAccount> {
    const info = await this.connection.getAccountInfo(pool);
    if (!info) throw new Error("pool account not found");
    return decodePool(pool, info.data);
  }

  async fetchEntry(entry: PublicKey): Promise<EntryAccount | null> {
    const info = await this.connection.getAccountInfo(entry);
    if (!info) return null;
    return decodeEntry(entry, info.data);
  }
}

export function decodePool(address: PublicKey, data: Buffer): PoolAccount {
  const r = reader(data, 8);
  return {
    address,
    authority: r.pubkey(),
    poolId: r.u64(),
    usdcMint: r.pubkey(),
    vault: r.pubkey(),
    pythFeedId: r.bytes(32),
    lockTs: r.i64(),
    settleTs: r.i64(),
    sigmaBps: r.u32(),
    exactBandBps: r.u32(),
    bonusMultiplierBps: r.u32(),
    feeBps: r.u16(),
    entryCount: r.u32(),
    scoredCount: r.u32(),
    claimedCount: r.u32(),
    totalStake: r.u64(),
    totalWeight: r.u128(),
    settledPrice: r.u64(),
    settledPublishTime: r.i64(),
    isSettled: r.bool(),
    refundEnabled: r.bool(),
    bump: r.u8(),
    vaultBump: r.u8(),
    minLockGapSecs: r.i64(),
  };
}

export function decodeEntry(address: PublicKey, data: Buffer): EntryAccount {
  const r = reader(data, 8);
  const pool = r.pubkey();
  const user = r.pubkey();
  const targetPrice = r.u64();
  const stake = r.u64();
  const builderCodeRaw = r.bytes(16);
  return {
    address,
    pool,
    user,
    targetPrice,
    stake,
    builderCodeRaw,
    builderCode: decodeBuilderCode(builderCodeRaw),
    weight: r.u128(),
    isScored: r.bool(),
    isClaimed: r.bool(),
    bump: r.u8(),
  };
}

function dedupeSigners(signers: Signer[]): Signer[] {
  const seen = new Set<string>();
  return signers.filter((signer) => {
    const key = signer.publicKey.toBase58();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function isAlreadyInUse(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  return /already in use|already been processed|0x0|already initialized/i.test(text) && /already in use|already initialized/i.test(text);
}
