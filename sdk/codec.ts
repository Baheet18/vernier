import { createHash } from "node:crypto";
import { PublicKey, type AccountMeta } from "@solana/web3.js";

export const PROGRAM_ID = new PublicKey("qJuxmeLCLwMwjQCAnan2GAanW4cU6DRqEsYEWf5yZj5");
export const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const SYSTEM_PROGRAM_ID = new PublicKey("11111111111111111111111111111111");

export const SOL_USD_FEED_ID = Buffer.from(
  "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
  "hex",
);

export const POOL_SEED = Buffer.from("pool");
export const ENTRY_SEED = Buffer.from("entry");
export const VAULT_SEED = Buffer.from("vault");

export const MIN_LOCK_GAP_SECS = 60;
export const SETTLEMENT_WINDOW_SECS = 30;
export const REFUND_GRACE_SECS = 300;

export function sighash(name: string): Buffer {
  return createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);
}

export function poolPda(poolId: bigint, programId: PublicKey = PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync(
    [POOL_SEED, Buffer.from(u64Bytes(poolId))],
    programId,
  )[0];
}

export function vaultPda(pool: PublicKey, programId: PublicKey = PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([VAULT_SEED, pool.toBuffer()], programId)[0];
}

export function entryPda(pool: PublicKey, user: PublicKey, programId: PublicKey = PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([ENTRY_SEED, pool.toBuffer(), user.toBuffer()], programId)[0];
}

export function encodeBuilderCode(code: string): Buffer {
  const out = Buffer.alloc(16);
  const bytes = Buffer.from(code);
  bytes.subarray(0, 16).copy(out);
  return out;
}

export function decodeBuilderCode(raw: Buffer): string {
  const end = raw.indexOf(0);
  return raw.subarray(0, end === -1 ? raw.length : end).toString("utf8");
}

export function u64Bytes(value: bigint): Uint8Array {
  const out = Buffer.alloc(8);
  out.writeBigUInt64LE(value);
  return out;
}

export function i64Bytes(value: bigint): Uint8Array {
  const out = Buffer.alloc(8);
  out.writeBigInt64LE(value);
  return out;
}

export function u32Bytes(value: number): Uint8Array {
  const out = Buffer.alloc(4);
  out.writeUInt32LE(value);
  return out;
}

export function u16Bytes(value: number): Uint8Array {
  const out = Buffer.alloc(2);
  out.writeUInt16LE(value);
  return out;
}

export function u128Bytes(value: bigint): Uint8Array {
  const out = Buffer.alloc(16);
  out.writeBigUInt64LE(value & ((1n << 64n) - 1n), 0);
  out.writeBigUInt64LE(value >> 64n, 8);
  return out;
}

export interface AccountLayoutReader {
  pubkey(): PublicKey;
  u64(): bigint;
  i64(): bigint;
  u32(): number;
  u16(): number;
  u128(): bigint;
  bool(): boolean;
  u8(): number;
  bytes(length: number): Buffer;
}

export function reader(data: Buffer, offset = 0): AccountLayoutReader {
  let cursor = offset;
  const take = (n: number) => {
    const slice = data.subarray(cursor, cursor + n);
    if (slice.length !== n) throw new Error("account data ended early");
    cursor += n;
    return slice;
  };
  return {
    pubkey: () => new PublicKey(take(32)),
    u64: () => take(8).readBigUInt64LE(),
    i64: () => take(8).readBigInt64LE(),
    u32: () => take(4).readUInt32LE(),
    u16: () => take(2).readUInt16LE(),
    u128: () => {
      const lo = take(8).readBigUInt64LE();
      const hi = take(8).readBigUInt64LE();
      return (hi << 64n) + lo;
    },
    bool: () => take(1)[0] === 1,
    u8: () => take(1)[0]!,
    bytes: (length) => Buffer.from(take(length)),
  };
}

export function meta(pubkey: PublicKey, isSigner: boolean, isWritable: boolean): AccountMeta {
  return { pubkey, isSigner, isWritable };
}
