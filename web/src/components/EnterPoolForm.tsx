"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { CheckCircle2, ExternalLink, Loader2 } from "lucide-react";
import type { EntryAccount, PoolAccount } from "@sdk/client.ts";
import { payoutAmount, score, usdToPrice1e8 } from "@sdk/math.ts";
import { explorerAccountUrl, explorerTxUrl } from "@/lib/config";
import {
  formatSigmaPercent,
  formatTestUsdc,
  formatUsdFrom1e8,
  formatUsdNumber,
  formatUtcTimestamp,
  parseTestUsdcToBaseUnits,
  shortenAddress,
} from "@/lib/format";
import { formatProtocolError, getPoolPhase } from "@/lib/pools";
import { enterPoolWithWallet, fetchWalletBalances } from "@/lib/wallet-tx";
import { FaucetModal } from "./FaucetModal";

interface EnterPoolFormProps {
  pool: PoolAccount;
  entries: EntryAccount[];
  liveMarkUsd: number | null;
  targetInput: string;
  onTargetInputChange: (val: string) => void;
  prefillStake?: string;
  prefillBuilderCode?: string;
  fromPhoenix?: boolean;
  onEntered: () => void;
}

export function EnterPoolForm({
  pool,
  entries,
  liveMarkUsd,
  targetInput,
  onTargetInputChange,
  prefillStake,
  prefillBuilderCode,
  fromPhoenix = false,
  onEntered,
}: EnterPoolFormProps) {
  const { connection } = useConnection();
  const wallet = useWallet();
  const { publicKey } = wallet;

  const [tab, setTab] = useState<"enter" | "info">("enter");
  const [stakeInput, setStakeInput] = useState(
    prefillStake && /^\d+(\.\d+)?$/.test(prefillStake.trim())
      ? prefillStake.trim()
      : "10",
  );
  const [builderCode, setBuilderCode] = useState(
    prefillBuilderCode?.trim().slice(0, 16) || "DIRECT",
  );
  const [balanceUsdc, setBalanceUsdc] = useState<bigint | null>(null);
  const [balanceSol, setBalanceSol] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [txSig, setTxSig] = useState<string | null>(null);
  const [faucetOpen, setFaucetOpen] = useState(false);

  useEffect(() => {
    if (prefillBuilderCode) {
      setBuilderCode(prefillBuilderCode.trim().slice(0, 16) || "DIRECT");
    }
  }, [prefillBuilderCode]);

  const loadBalances = useCallback(async () => {
    if (!publicKey) {
      setBalanceUsdc(null);
      setBalanceSol(null);
      return;
    }
    try {
      const bal = await fetchWalletBalances(connection, publicKey, pool.usdcMint);
      setBalanceUsdc(bal.testUsdcBaseUnits);
      setBalanceSol(bal.sol);
    } catch {
      // ignore transient RPC errors
    }
  }, [connection, publicKey, pool.usdcMint]);

  useEffect(() => {
    loadBalances();
  }, [loadBalances]);

  const existingEntry = useMemo(() => {
    if (!publicKey) return null;
    return entries.find((e) => e.user.equals(publicKey)) ?? null;
  }, [entries, publicKey]);

  const phase = getPoolPhase(pool, Math.floor(Date.now() / 1000));
  const isOpen = phase === "open";

  const numericTarget = Number(targetInput);
  const baseAnchor = liveMarkUsd ?? (Number.isFinite(numericTarget) && numericTarget > 0 ? numericTarget : 68);
  const sliderMin = Math.max(1, Number((baseAnchor * 0.85).toFixed(2)));
  const sliderMax = Number((baseAnchor * 1.18).toFixed(2));
  const sliderVal =
    Number.isFinite(numericTarget) && numericTarget > 0
      ? Math.max(sliderMin, Math.min(sliderMax, numericTarget))
      : baseAnchor;

  // Live exact-hit payout & 1.5x exact zone estimate using SDK maths
  const estimate = useMemo(() => {
    if (!targetInput.trim()) return null;
    try {
      const target1e8 = usdToPrice1e8(targetInput);
      const stakeUnits = parseTestUsdcToBaseUnits(stakeInput || "10");
      if (target1e8 <= 0n || stakeUnits <= 0n) return null;

      const tUsd = Number(targetInput);
      const sigma = pool.sigmaBps / 10_000;
      const band = (pool.exactBandBps / 10_000) * sigma;
      const exactLow = tUsd * Math.exp(-band);
      const exactHigh = tUsd * Math.exp(band);

      // Simulate settlement landing right on user's target
      const myScore = score(
        target1e8,
        target1e8,
        stakeUnits,
        pool.sigmaBps,
        pool.exactBandBps,
        pool.bonusMultiplierBps,
      );
      let othersWeight = 0n;
      for (const e of entries) {
        const s = score(
          e.targetPrice,
          target1e8,
          e.stake,
          pool.sigmaBps,
          pool.exactBandBps,
          pool.bonusMultiplierBps,
        );
        othersWeight += s.weight;
      }
      const totalPot = pool.totalStake + stakeUnits;
      const totalWeight = othersWeight + myScore.weight;
      const estPayout =
        totalWeight > 0n
          ? payoutAmount(totalPot, myScore.weight, totalWeight)
          : stakeUnits;
      const mult =
        stakeUnits > 0n ? Number(estPayout) / Number(stakeUnits) : 1;

      return { exactLow, exactHigh, estPayout, mult };
    } catch {
      return null;
    }
  }, [targetInput, stakeInput, pool, entries]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setTxSig(null);

    if (!publicKey) {
      setError("Connect Phantom or Solflare on Solana Devnet to enter.");
      return;
    }
    if (existingEntry) {
      setError("You already have an entry in this pool");
      return;
    }

    let targetPrice: bigint;
    let stake: bigint;
    try {
      targetPrice = usdToPrice1e8(targetInput);
      if (targetPrice <= 0n) {
        throw new Error("Target price must be greater than zero.");
      }
      stake = parseTestUsdcToBaseUnits(stakeInput);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Check your target price and stake.",
      );
      return;
    }

    setSubmitting(true);
    try {
      const sig = await enterPoolWithWallet(connection, wallet, pool, {
        targetPrice,
        stake,
        builderCode: builderCode.trim() || "DIRECT",
      });
      setTxSig(sig);
      await loadBalances();
      onEntered();
    } catch (err) {
      setError(formatProtocolError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <aside className="rounded-[18px] border border-line bg-canvas p-6">
        {/* Public.com underlined order tabs */}
        <div className="-mx-6 -mt-6 mb-5 flex gap-7 border-b border-line px-6">
          <button
            type="button"
            onClick={() => setTab("enter")}
            className={`border-b-2 py-4 text-sm font-semibold transition ${
              tab === "enter"
                ? "border-ink text-ink"
                : "border-transparent text-muted hover:text-ink"
            }`}
          >
            Place target
          </button>
          <button
            type="button"
            onClick={() => setTab("info")}
            className={`border-b-2 py-4 text-sm font-semibold transition ${
              tab === "info"
                ? "border-ink text-ink"
                : "border-transparent text-muted hover:text-ink"
            }`}
          >
            Pool info
          </button>
        </div>

        {tab === "info" ? (
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-[#F3F4F6] pb-2.5">
              <span className="text-muted">Pool address</span>
              <a
                href={explorerAccountUrl(pool.address)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono font-medium text-royal hover:underline"
              >
                {shortenAddress(pool.address.toBase58(), 5)}
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            <div className="flex items-center justify-between border-b border-[#F3F4F6] pb-2.5">
              <span className="text-muted">Test USDC mint</span>
              <a
                href={explorerAccountUrl(pool.usdcMint)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono font-medium text-royal hover:underline"
              >
                {shortenAddress(pool.usdcMint.toBase58(), 5)}
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            <div className="flex items-center justify-between border-b border-[#F3F4F6] pb-2.5">
              <span className="text-muted">Lock time</span>
              <span className="font-mono text-ink">
                {formatUtcTimestamp(pool.lockTs)}
              </span>
            </div>
            <div className="flex items-center justify-between border-b border-[#F3F4F6] pb-2.5">
              <span className="text-muted">Expiry / settlement</span>
              <span className="font-mono text-ink">
                {formatUtcTimestamp(pool.settleTs)}
              </span>
            </div>
            <div className="flex items-center justify-between border-b border-[#F3F4F6] pb-2.5">
              <span className="text-muted">Volatility (sigma)</span>
              <span className="font-mono text-ink">
                {formatSigmaPercent(pool.sigmaBps)} ({pool.sigmaBps} bps)
              </span>
            </div>
            <div className="flex items-center justify-between border-b border-[#F3F4F6] pb-2.5">
              <span className="text-muted">Exact bonus band</span>
              <span className="font-mono text-ink">
                {(pool.bonusMultiplierBps / 10_000).toFixed(1)}x within{" "}
                {(pool.exactBandBps / 10_000).toFixed(2)} sigma
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted">Protocol fee</span>
              <span className="font-mono text-ink">
                {(pool.feeBps / 100).toFixed(2)}%
              </span>
            </div>
          </div>
        ) : existingEntry ? (
          <div className="space-y-3 rounded-2xl border border-emerald-200 bg-accent-light p-4 text-sm text-emerald-950">
            <p className="font-semibold">
              You already have an entry in this pool
            </p>
            <p className="text-xs leading-relaxed text-emerald-900">
              Your target is{" "}
              <strong className="font-mono">
                {formatUsdFrom1e8(existingEntry.targetPrice)}
              </strong>{" "}
              with{" "}
              <strong className="font-mono">
                {formatTestUsdc(existingEntry.stake)} test USDC
              </strong>{" "}
              staked ({existingEntry.builderCode || "DIRECT"}).
            </p>
          </div>
        ) : !isOpen ? (
          <div className="rounded-2xl border border-line bg-tint p-4 text-sm text-muted">
            The entry window for this pool is closed. New targets are no longer
            accepted.
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {(fromPhoenix || builderCode !== "DIRECT") && (
              <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-accent-light px-3 py-2 text-xs text-accent-dark">
                <span>Prefilled via builder integration</span>
                <span className="font-mono font-semibold">{builderCode}</span>
              </div>
            )}

            {/* Inline Target Price row */}
            <div className="flex items-center justify-between gap-3">
              <label
                htmlFor="target-price"
                className="text-sm font-medium text-ink/80"
              >
                Target price
              </label>
              <div className="relative w-36">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-sm text-muted">
                  $
                </span>
                <input
                  id="target-price"
                  type="text"
                  inputMode="decimal"
                  placeholder={liveMarkUsd ? liveMarkUsd.toFixed(2) : "69.50"}
                  value={targetInput}
                  onChange={(e) => onTargetInputChange(e.target.value)}
                  className="w-full rounded-[10px] border border-[#D5D9E0] bg-canvas py-2 pl-7 pr-3 text-right font-mono text-[15px] font-semibold text-ink focus:border-ink focus:outline-none"
                  required
                />
              </div>
            </div>

            {/* Smooth target slider */}
            <input
              type="range"
              aria-label="Target price slider"
              min={sliderMin}
              max={sliderMax}
              step={0.1}
              value={sliderVal}
              onChange={(e) =>
                onTargetInputChange(Number(e.target.value).toFixed(2))
              }
              className="vernier-slider w-full"
            />

            {/* Quick target chips */}
            {liveMarkUsd !== null && (
              <div className="grid grid-cols-4 gap-1.5 font-mono text-xs">
                {[
                  { label: "Mark", mult: 1 },
                  { label: "+2%", mult: 1.02 },
                  { label: "+5%", mult: 1.05 },
                  { label: "+10%", mult: 1.1 },
                ].map((chip) => {
                  const chipVal = (liveMarkUsd * chip.mult).toFixed(2);
                  const active = targetInput === chipVal;
                  return (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => onTargetInputChange(chipVal)}
                      className={`rounded-lg border py-1.5 font-medium transition ${
                        active
                          ? "border-accent bg-accent-light text-accent-dark"
                          : "border-line bg-tint text-muted hover:text-ink"
                      }`}
                    >
                      {chip.label}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Inline Stake row */}
            <div className="flex items-center justify-between gap-3 pt-1">
              <label
                htmlFor="stake-amount"
                className="text-sm font-medium text-ink/80"
              >
                Stake (test USDC)
              </label>
              <input
                id="stake-amount"
                type="text"
                inputMode="decimal"
                placeholder="10"
                value={stakeInput}
                onChange={(e) => setStakeInput(e.target.value)}
                className="w-36 rounded-[10px] border border-[#D5D9E0] bg-canvas px-3 py-2 text-right font-mono text-[15px] font-semibold text-ink focus:border-ink focus:outline-none"
                required
              />
            </div>

            <div className="-mt-1 flex items-center justify-between text-xs">
              <span className="font-mono text-muted">
                {publicKey && balanceUsdc !== null
                  ? `Bal: ${formatTestUsdc(balanceUsdc)} test USDC`
                  : "Demo test USDC"}
              </span>
              <button
                type="button"
                onClick={() => setFaucetOpen(true)}
                className="font-medium text-royal hover:underline"
              >
                Mint test USDC
              </button>
            </div>

            <div className="grid grid-cols-4 gap-1.5 font-mono text-xs">
              {["5", "10", "25", "50"].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setStakeInput(preset)}
                  className={`rounded-lg border py-1.5 font-medium transition ${
                    stakeInput === preset
                      ? "border-accent bg-accent-light text-accent-dark"
                      : "border-line bg-tint text-muted hover:text-ink"
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>

            {/* Clean readout divider */}
            <div className="space-y-2 border-t border-line pt-4 text-[13px]">
              {estimate && (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted">
                      1.5x weight bonus (z &le; 0.25)
                    </span>
                    <span className="whitespace-nowrap font-mono font-semibold tabular-nums text-ink">
                      {formatUsdNumber(estimate.exactLow)} to{" "}
                      {formatUsdNumber(estimate.exactHigh)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted">Est. payout if exact</span>
                    <span className="font-mono font-semibold tabular-nums text-accent">
                      {formatTestUsdc(estimate.estPayout)} test USDC (
                      {estimate.mult.toFixed(1)}x)
                    </span>
                  </div>
                </>
              )}
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted">Protocol fee</span>
                <span className="font-mono font-semibold text-ink">0%</span>
              </div>
            </div>

            {publicKey && balanceSol !== null && balanceSol < 0.005 && (
              <div className="rounded-xl border border-amber-200 bg-warm-light p-3 text-xs text-amber-950">
                Low devnet SOL ({balanceSol.toFixed(4)} SOL). Top up devnet SOL
                for entry account rent (~0.002 SOL).
              </div>
            )}

            <button
              type="submit"
              disabled={!publicKey || submitting}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-ink py-3 text-sm font-semibold text-white transition hover:bg-ink/85 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Confirming on devnet...
                </>
              ) : publicKey ? (
                `Stake ${stakeInput || "0"} test USDC`
              ) : (
                "Connect wallet to enter"
              )}
            </button>

            <p className="text-center text-xs text-muted">
              One target per wallet &middot; 100% of pot distributed by
              proximity
            </p>
          </form>
        )}

        {error && (
          <div className="mt-4 rounded-xl border border-amber-200 bg-warm-light p-3 text-xs font-medium text-amber-950">
            {error}
          </div>
        )}

        {txSig && (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-accent-light p-3 text-xs text-emerald-950">
            <div className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
              <div>
                <p className="font-medium">Entry confirmed on Solana devnet.</p>
                <a
                  href={explorerTxUrl(txSig)}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1 inline-flex items-center gap-1 font-mono underline"
                >
                  View transaction
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          </div>
        )}
      </aside>

      <FaucetModal
        open={faucetOpen}
        onClose={() => setFaucetOpen(false)}
        mintAddress={pool.usdcMint.toBase58()}
        onMinted={loadBalances}
      />
    </>
  );
}
