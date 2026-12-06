import { FP, price1e8ToUsd } from "@sdk/math.ts";

export function formatTestUsdc(baseUnits: bigint, decimals = 2): string {
  const negative = baseUnits < 0n;
  const abs = negative ? -baseUnits : baseUnits;
  const whole = abs / 1_000_000n;
  const fracRaw = (abs % 1_000_000n).toString().padStart(6, "0");
  const frac = fracRaw.slice(0, decimals);
  const wholeFormatted = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const sign = negative ? "-" : "";
  return decimals > 0 ? `${sign}${wholeFormatted}.${frac}` : `${sign}${wholeFormatted}`;
}

export function parseTestUsdcToBaseUnits(input: string): bigint {
  const trimmed = input.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(trimmed)) {
    throw new Error("Enter a valid positive test USDC amount (up to 6 decimals).");
  }
  const [whole, frac = ""] = trimmed.split(".");
  const padded = `${frac}000000`.slice(0, 6);
  const amount = BigInt(whole) * 1_000_000n + BigInt(padded);
  if (amount <= 0n) {
    throw new Error("Stake must be greater than zero.");
  }
  return amount;
}

export function formatUsdFrom1e8(price: bigint, minDecimals = 2): string {
  if (price === 0n) return "$0.00";
  const raw = price1e8ToUsd(price);
  const [whole, frac = ""] = raw.split(".");
  const wholeFormatted = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const displayFrac =
    frac.length >= minDecimals
      ? frac.slice(0, Math.max(minDecimals, Math.min(4, frac.length)))
      : frac.padEnd(minDecimals, "0");
  return `$${wholeFormatted}.${displayFrac}`;
}

export function formatUsdNumber(value: number, decimals = 2): string {
  if (!Number.isFinite(value)) return "$0.00";
  return `$${value.toLocaleString("en-GB", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function shortenAddress(address: string, chars = 4): string {
  if (address.length <= chars * 2 + 3) return address;
  return `${address.slice(0, chars)}...${address.slice(-chars)}`;
}

export function formatUtcTimestamp(tsSecs: bigint | number): string {
  const ms = Number(tsSecs) * 1000;
  const d = new Date(ms);
  return (
    d.toLocaleString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "UTC",
    }) + " UTC"
  );
}

export function formatShortTimestamp(tsSecs: bigint | number): string {
  const ms = Number(tsSecs) * 1000;
  const d = new Date(ms);
  return (
    d.toLocaleString("en-GB", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "UTC",
    }) + " UTC"
  );
}

export function formatCountdown(targetTsSecs: bigint | number, nowMs: number): string {
  const diffSecs = Math.floor(Number(targetTsSecs) - nowMs / 1000);
  if (diffSecs <= 0) return "Passed";
  const days = Math.floor(diffSecs / 86400);
  const hours = Math.floor((diffSecs % 86400) / 3600);
  const mins = Math.floor((diffSecs % 3600) / 60);
  const secs = diffSecs % 60;
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${String(mins).padStart(2, "0")}m ${String(secs).padStart(2, "0")}s`;
  return `${String(mins).padStart(2, "0")}m ${String(secs).padStart(2, "0")}s`;
}

export function formatSigmaPercent(sigmaBps: number): string {
  return `${(sigmaBps / 100).toFixed(2)}%`;
}

export function formatZScore(zFp: bigint): string {
  return (Number(zFp) / Number(FP)).toFixed(2);
}

export function formatClosenessScore(expNegFp: bigint): number {
  return (Number(expNegFp) / Number(FP)) * 100;
}
