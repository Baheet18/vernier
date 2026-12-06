"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { ArrowLeft, RefreshCw } from "lucide-react";
import type { EntryAccount, PoolAccount } from "@sdk/client.ts";
import { EnterPoolForm } from "@/components/EnterPoolForm";
import { EntryList } from "@/components/EntryList";
import { PoolSignalChart } from "@/components/PoolSignalChart";
import { SettlementPanel } from "@/components/SettlementPanel";
import { StatusBadge } from "@/components/StatusBadge";
import { feedAssetLabel } from "@/lib/config";
import {
  formatCountdown,
  formatShortTimestamp,
  formatTestUsdc,
  formatUsdNumber,
} from "@/lib/format";
import {
  computePoolSignal,
  fetchPoolByAddress,
  fetchPoolEntries,
  getPoolKindLabel,
  getPoolPhase,
} from "@/lib/pools";

function PoolWorkspaceInner() {
  const params = useParams<{ address: string }>();
  const searchParams = useSearchParams();
  const { connection } = useConnection();

  const poolAddress = params?.address || "";
  const prefillTarget = searchParams.get("target") || "";
  const prefillStake = searchParams.get("stake") || undefined;
  const prefillBuilderCode = searchParams.get("builderCode") || undefined;
  const fromPhoenix = searchParams.get("source") === "phoenix";

  const [pool, setPool] = useState<PoolAccount | null>(null);
  const [entries, setEntries] = useState<EntryAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [liveMarkUsd, setLiveMarkUsd] = useState<number | null>(null);
  const [targetInput, setTargetInput] = useState(prefillTarget);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (prefillTarget) setTargetInput(prefillTarget);
  }, [prefillTarget]);

  const loadPoolData = useCallback(async () => {
    if (!poolAddress) return;
    setLoading(true);
    setError(null);
    try {
      const fetched = await fetchPoolByAddress(connection, poolAddress);
      if (!fetched) {
        setError("Pool account was not found on Solana devnet.");
        setPool(null);
        setEntries([]);
        return;
      }
      const list = await fetchPoolEntries(connection, fetched.address);
      setPool(fetched);
      setEntries(list);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not load this pool from Solana devnet.",
      );
    } finally {
      setLoading(false);
    }
  }, [connection, poolAddress]);

  const loadMark = useCallback(async () => {
    try {
      const res = await fetch("/api/phoenix/mark");
      if (!res.ok) return;
      const data = (await res.json()) as { priceUsd?: number };
      if (typeof data.priceUsd === "number") {
        setLiveMarkUsd(data.priceUsd);
        setTargetInput((prev) =>
          prev.trim() === "" ? (data.priceUsd! * 1.03).toFixed(2) : prev,
        );
      }
    } catch {
      // Keep previous mark
    }
  }, []);

  useEffect(() => {
    loadPoolData();
    loadMark();
    const markTimer = setInterval(loadMark, 15_000);
    return () => clearInterval(markTimer);
  }, [loadPoolData, loadMark]);

  useEffect(() => {
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  if (loading && !pool) {
    return (
      <div className="grid gap-10 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-8">
          <div className="h-24 animate-pulse rounded-2xl bg-tint" />
          <div className="h-64 animate-pulse rounded-2xl bg-tint" />
        </div>
        <div className="h-96 animate-pulse rounded-2xl bg-tint lg:col-span-4" />
      </div>
    );
  }

  if (error || !pool) {
    return (
      <div className="space-y-4">
        <Link
          href="/markets"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to markets
        </Link>
        <div className="rounded-2xl border border-amber-200 bg-warm-light p-6 text-sm text-amber-950">
          {error || "Pool not found."}
        </div>
      </div>
    );
  }

  const nowSecs = Math.floor(nowMs / 1000);
  const phase = getPoolPhase(pool, nowSecs);
  const signal = computePoolSignal(entries);
  const asset = feedAssetLabel(pool.pythFeedId);
  const isFastDemo = getPoolKindLabel(pool) === "3-minute demo";
  const parsedTarget = Number(targetInput);
  const selectedTargetUsd =
    Number.isFinite(parsedTarget) && parsedTarget > 0 ? parsedTarget : null;

  const medianDiffPct =
    signal.weightedMedianUsd !== null && liveMarkUsd !== null && liveMarkUsd > 0
      ? ((signal.weightedMedianUsd - liveMarkUsd) / liveMarkUsd) * 100
      : null;

  return (
    <div className="grid gap-10 lg:grid-cols-12 lg:items-start">
      {/* Left Column: Borderless Public.com asset view + Trepa precision curve */}
      <div className="min-w-0 space-y-5 lg:col-span-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <Link
              href="/markets"
              className="inline-flex items-center gap-1 hover:text-ink"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Markets
            </Link>
            <span>/</span>
            <span className="font-medium text-ink">{asset}</span>
            <StatusBadge phase={phase} />
            {isFastDemo && (
              <span className="rounded-full bg-warm-light px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-amber-900">
                FAST DEMO
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              loadPoolData();
              loadMark();
            }}
            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-canvas px-3 py-1 text-xs font-medium text-muted hover:text-ink"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        {/* Asset title & schedule hairline */}
        <div className="space-y-1.5 border-b border-line pb-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-baseline sm:justify-between">
            <h1 className="font-serif text-4xl font-normal tracking-tight text-ink">
              {asset}
            </h1>
            <p className="font-mono text-xs tabular-nums text-muted">
              Expires {formatShortTimestamp(pool.settleTs)} &middot; Locks{" "}
              <strong className="text-ink">
                {formatCountdown(pool.lockTs, nowMs)}
              </strong>{" "}
              &middot; Settles{" "}
              <strong className="text-ink">
                {formatCountdown(pool.settleTs, nowMs)}
              </strong>
            </p>
          </div>
          <p className="text-xs text-muted">
            Entries lock prior to expiry to prevent last-second price sniping.
          </p>
        </div>

        {/* Live price & crowd median row */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="font-serif text-4xl font-normal leading-none tabular-nums text-ink">
              {liveMarkUsd !== null ? formatUsdNumber(liveMarkUsd) : "Loading..."}
            </p>
            <p className="mt-2 text-xs text-muted">
              Live mark via Pyth Oracle
              {signal.weightedMedianUsd !== null && (
                <>
                  {" "}
                  &middot;{" "}
                  <span className="font-mono text-[11px] uppercase tracking-wider">
                    Crowd median
                  </span>{" "}
                  <strong className="font-mono text-accent">
                    {formatUsdNumber(signal.weightedMedianUsd)}
                    {medianDiffPct !== null
                      ? ` (${medianDiffPct >= 0 ? "+" : ""}${medianDiffPct.toFixed(1)}%)`
                      : ""}
                  </strong>
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-5 font-mono text-xs tabular-nums text-muted">
            <span>
              Pot{" "}
              <strong className="text-ink">
                {formatTestUsdc(pool.totalStake)} test USDC
              </strong>
            </span>
            <span>
              Entries <strong className="text-ink">{pool.entryCount}</strong>
            </span>
          </div>
        </div>

        {/* Borderless interactive precision curve */}
        <PoolSignalChart
          pool={pool}
          entries={entries}
          liveMarkUsd={liveMarkUsd}
          selectedTargetUsd={selectedTargetUsd}
          onSelectTargetUsd={(price) => setTargetInput(price.toFixed(2))}
        />

        {/* Settlement / Refund status panel */}
        <SettlementPanel
          pool={pool}
          entries={entries}
          nowMs={nowMs}
          onUpdated={loadPoolData}
        />

        {/* Underlined Entries / Payout rules tabs */}
        <EntryList pool={pool} entries={entries} />
      </div>

      {/* Right Column: Sticky Public.com Order Card */}
      <div className="min-w-0 lg:sticky lg:top-24 lg:col-span-4">
        <EnterPoolForm
          pool={pool}
          entries={entries}
          liveMarkUsd={liveMarkUsd}
          targetInput={targetInput}
          onTargetInputChange={setTargetInput}
          prefillStake={prefillStake}
          prefillBuilderCode={prefillBuilderCode}
          fromPhoenix={fromPhoenix}
          onEntered={loadPoolData}
        />
      </div>
    </div>
  );
}

export function PoolWorkspace() {
  return (
    <Suspense
      fallback={
        <div className="grid gap-10 lg:grid-cols-12">
          <div className="h-80 animate-pulse rounded-2xl bg-tint lg:col-span-8" />
          <div className="h-80 animate-pulse rounded-2xl bg-tint lg:col-span-4" />
        </div>
      }
    >
      <PoolWorkspaceInner />
    </Suspense>
  );
}
