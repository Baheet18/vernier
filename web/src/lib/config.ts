import { PublicKey } from "@solana/web3.js";
import { PROGRAM_ID, SOL_USD_FEED_ID } from "@sdk/codec.ts";

export const SOLANA_RPC_URL =
  process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "https://api.devnet.solana.com";

export const DEFAULT_TEST_USDC_MINT =
  process.env.NEXT_PUBLIC_TEST_USDC_MINT ||
  "GpPS7fywMeTbRGVmYSB3wrfhfUfHFDyxnoJtWwmn7CFu";

export const FEATURED_POOL_ADDRESS =
  process.env.NEXT_PUBLIC_FEATURED_POOL ||
  "6URwTqu2A6CfgKajeQ2J34xjz2EABTnC3hvQGVHok5qa";

export const PRECISION_POOLS_PROGRAM_ID = PROGRAM_ID;
export const TEST_USDC_DECIMALS = 6;
export const SOLANA_DEVNET_FAUCET_URL = "https://faucet.solana.com/";

export function explorerAccountUrl(address: string | PublicKey): string {
  const key = typeof address === "string" ? address : address.toBase58();
  return `https://explorer.solana.com/address/${key}?cluster=devnet`;
}

export function explorerTxUrl(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}

export function feedAssetLabel(feedId: Buffer): string {
  if (feedId.equals(SOL_USD_FEED_ID)) {
    return "SOL / USD";
  }
  return `Feed ${feedId.subarray(0, 4).toString("hex")}`;
}
