"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { ArrowRight, Plus, RefreshCw } from "lucide-react";
import type { EntryAccount, PoolAccount } from "@sdk/client.ts";
import { price1e8ToUsd } from "@sdk/math.ts";
import { CreatePoolModal } from "@/components/CreatePoolModal";
import { MiniCurveSvg } from "@/components/MiniCurveSvg";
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
  fetchAllEntries,
  fetchAllPools,
  getPoolKindLabel,
  getPoolPhase,
} from "@/lib/pools";

type FilterTab = "open" | "settled" | "refund" | "all";

const UPCOMING_ASSETS = [
  { pair: "BTC / USD", feed: "Pyth BTC/USD feed" },
  { pair: "ETH / USD", feed: "Pyth ETH/USD feed" },
  { pair: "HYPE / USD", feed: "Pyth HYPE/USD feed" },
] as const;

export default function MarketsPage() {
  const { connection } = useConnection();
  const [pools, setPools] = useState<PoolAccount[]>([]);
  const [entries, setEntries] = useState<EntryAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterTab>("open");
  const [showEmptyPools, setShowEmptyPools] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [markUsd, setMarkUsd] = useState<number | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const loadPools = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [poolList, entryList] = await Promise.all([
        fetchAllPools(connection),
        fetchAllEntries(connection),
      ]);
      setPools(poolList);
      setEntries(entryList);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not load markets from Solana devnet.",
      );
    } finally {
      setLoading(false);
    }
  }, [connection]);

  const loadMark = useCallback(async () => {
    try {
      const res = await fetch("/api/phoenix/mark");
      if (!res.ok) return;
      const data = (await res.json()) as { priceUsd?: number };
      if (typeof data.priceUsd === "number") setMarkUsd(data.priceUsd);
    } catch {
      // keep previous mark
    }
  }, []);

  useEffect(() => {
    loadPools();
    loadMark();
  }, [loadPools, loadMark]);

  useEffect(() => {
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  const nowSecs = Math.floor(nowMs / 1000);

  const entriesByPool = useMemo(() => {
    const map = new Map<string, EntryAccount[]>();
    for (const entry of entries) {
      const key = entry.pool.toBase58();
      const list = map.get(key) ?? [];
      list.push(entry);
      map.set(key, list);
    }
    return map;
  }, [entries]);

  const openCount = useMemo(
    () =>
      pools.filter((p) => {
        const ph = getPoolPhase(p, nowSecs);
        return ph === "open" || ph === "locked" || ph === "settling";
      }).length,
    [pools, nowSecs],
  );

  const emptyOpenCount = useMemo(
    () =>
      pools.filter((p) => {
        const ph = getPoolPhase(p, nowSecs);
        return (
          (ph === "open" || ph === "locked" || ph === "settling") &&
          p.entryCount === 0 &&
          getPoolKindLabel(p) !== "3-minute demo"
        );
      }).length,
    [pools, nowSecs],
  );

  const hasOpenFastDemo = useMemo(
    () =>
      pools.some((p) => {
        const ph = getPoolPhase(p, nowSecs);
        return (
          (ph === "open" || ph === "locked" || ph === "settling") &&
          getPoolKindLabel(p) === "3-minute demo"
        );
      }),
    [pools, nowSecs],
  );

  const latestFastDemoEntries = useMemo(() => {
    const latestDemo = pools.find((p) => getPoolKindLabel(p) === "3-minute demo");
    return latestDemo ? entriesByPool.get(latestDemo.address.toBase58()) ?? [] : [];
  }, [pools, entriesByPool]);

  const filteredPools = useMemo(() => {
    const byTab = pools.filter((pool) => {
      const phase = getPoolPhase(pool, nowSecs);
      if (filter === "all") return true;
      if (filter === "open") {
        return phase === "open" || phase === "locked" || phase === "settling";
      }
      if (filter === "settled") {
        return phase === "settled" || phase === "settled_scoring";
      }
      return (
        phase === "refund_open" ||
        phase === "refund_ready" ||
        phase === "awaiting_refund"
      );
    });

    const visible =
      filter === "open" && !showEmptyPools
        ? (() => {
            const preferred = byTab.filter(
              (p) => p.entryCount > 0 || getPoolKindLabel(p) === "3-minute demo",
            );
            return preferred.length > 0 ? preferred : byTab;
          })()
        : byTab;

    // Keep active 3-Min Sprint pools surfaced first for immediate demo access
    return [...visible].sort((a, b) => {
      const aSprint = getPoolKindLabel(a) === "3-minute demo" ? 0 : 1;
      const bSprint = getPoolKindLabel(b) === "3-minute demo" ? 0 : 1;
      return aSprint - bSprint;
    });
  }, [pools, filter, showEmptyPools, nowSecs]);

  return (
    <div className="space-y-6">
      {/* Header row */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <h1 className="font-serif text-4xl font-normal tracking-tight text-ink">
          Markets
        </h1>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-xs tabular-nums text-muted">
          {markUsd !== null && (
            <span>
              Live mark via Pyth Oracle{" "}
              <strong className="text-ink">{formatUsdNumber(markUsd)}</strong>
            </span>
          )}
          <span>&middot;</span>
          <span>
            {openCount} {openCount === 1 ? "open pool" : "open pools"}
          </span>
        </div>
      </div>

      {/* Single-row toolbar */}
      <div className="flex flex-col gap-3 border-b border-line pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-ink px-3.5 py-1.5 text-xs font-medium text-white">
            All
          </span>
          <span className="rounded-full border border-line bg-tint px-3.5 py-1.5 text-xs font-medium text-ink">
            SOL / USD
          </span>
          <span className="rounded-full border border-[#F0F1F4] bg-[#FAFAFB] px-3.5 py-1.5 text-xs font-medium text-[#9CA3AF]">
            BTC / USD <span className="ml-1 text-[10px]">soon</span>
          </span>
          <span className="rounded-full border border-[#F0F1F4] bg-[#FAFAFB] px-3.5 py-1.5 text-xs font-medium text-[#9CA3AF]">
            ETH / USD <span className="ml-1 text-[10px]">soon</span>
          </span>
          <span className="rounded-full border border-[#F0F1F4] bg-[#FAFAFB] px-3.5 py-1.5 text-xs font-medium text-[#9CA3AF]">
            HYPE / USD <span className="ml-1 text-[10px]">soon</span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex rounded-full border border-line bg-[#F3F4F6] p-0.5 text-xs">
            {(
              [
                { id: "open", label: "Open" },
                { id: "settled", label: "Settled" },
                { id: "refund", label: "Refund" },
                { id: "all", label: "All" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`rounded-full px-3 py-1 font-medium transition ${
                  filter === tab.id
                    ? "bg-canvas text-ink shadow-sm"
                    : "text-muted hover:text-ink"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1 rounded-full border border-[#D5D9E0] bg-canvas px-3.5 py-1.5 text-xs font-medium text-ink transition hover:border-ink/40 hover:bg-tint"
          >
            <Plus className="h-3.5 w-3.5" />
            New pool
          </button>

          <button
            type="button"
            onClick={() => {
              loadPools();
              loadMark();
            }}
            className="rounded-full border border-line bg-canvas p-1.5 text-muted hover:text-ink"
            aria-label="Refresh markets"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {filter === "open" && emptyOpenCount > 0 && (
        <div className="flex justify-end">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted">
            <input
              type="checkbox"
              checked={showEmptyPools}
              onChange={(e) => setShowEmptyPools(e.target.checked)}
              className="rounded border-line accent-ink"
            />
            Show empty pools ({emptyOpenCount})
          </label>
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-amber-200 bg-warm-light p-4 text-sm text-amber-950">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid gap-5 md:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-64 animate-pulse rounded-[18px] border border-line bg-tint/50"
            />
          ))}
        </div>
      ) : filteredPools.length === 0 ? (
        <div className="rounded-[18px] border border-dashed border-line bg-canvas px-6 py-14 text-center">
          <p className="text-sm font-medium text-ink">
            No pools match this filter right now.
          </p>
          <p className="mt-1 text-xs text-muted">
            Switch to All to inspect past pools, or click + New pool to open a
            3-minute demo round.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="grid gap-5 md:grid-cols-2">
            {/* Always surface a 3-Min Sprint (FAST DEMO) launch card on Open/All when no live sprint is running */}
            {(filter === "open" || filter === "all") && !hasOpenFastDemo && (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="group flex flex-col justify-between rounded-[18px] border border-line bg-canvas p-6 text-left transition hover:border-ink/30"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-semibold text-ink">
                          SOL / USD
                        </span>
                        <span className="rounded-full bg-[#F3F4F6] px-2.5 py-0.5 text-[11px] font-medium text-muted">
                          3-Min Sprint
                        </span>
                        <span className="rounded-full bg-warm-light px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-amber-900">
                          FAST DEMO
                        </span>
                      </div>
                      <p className="mt-1 font-mono text-xs text-muted">
                        90s entry lock &middot; 2m settlement loop
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-light px-2.5 py-1 text-xs font-medium text-accent">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                      Ready
                    </span>
                  </div>

                  <div className="mt-4 rounded-2xl border border-[#EEF0F3] bg-[#F8F9FB] px-4 pt-3.5 pb-2.5">
                    <div className="mb-1 flex items-start justify-between gap-3">
                      <div>
                        <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
                          LIVE SPOT ANCHOR
                        </p>
                        <div className="mt-0.5 flex flex-wrap items-baseline gap-2">
                          <span className="font-serif text-[28px] font-normal leading-none tabular-nums text-ink">
                            {markUsd !== null ? formatUsdNumber(markUsd) : "..."}
                          </span>
                        </div>
                      </div>
                      {markUsd !== null && (
                        <span className="font-mono text-xs font-medium text-amber-700">
                          Live {formatUsdNumber(markUsd)}
                        </span>
                      )}
                    </div>

                    <MiniCurveSvg
                      entries={latestFastDemoEntries}
                      liveMarkUsd={markUsd}
                      settledPriceUsd={null}
                      sigmaBps={150}
                    />
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#F0F1F4] pt-3.5 text-xs">
                  <span className="font-mono text-muted">
                    Mints 1,000 USD on devnet
                  </span>
                  <span className="inline-flex items-center gap-1 font-medium text-royal group-hover:underline">
                    Launch 3-min sprint
                    <ArrowRight className="h-3.5 w-3.5" />
                  </span>
                </div>
              </button>
            )}

            {filteredPools.map((pool) => {
              const phase = getPoolPhase(pool, nowSecs);
              const poolEntries = entriesByPool.get(pool.address.toBase58()) ?? [];
              const signal = computePoolSignal(poolEntries);
              const kind = getPoolKindLabel(pool);
              const isFastDemo = kind === "3-minute demo";
              const settledUsd =
                pool.isSettled && pool.settledPrice > 0n
                  ? Number(price1e8ToUsd(pool.settledPrice))
                  : null;
              const medianUsd = signal.weightedMedianUsd;
              const diffPct =
                medianUsd !== null && markUsd !== null && markUsd > 0
                  ? ((medianUsd - markUsd) / markUsd) * 100
                  : null;

              return (
                <Link
                  key={pool.address.toBase58()}
                  href={`/markets/${pool.address.toBase58()}`}
                  className="group flex flex-col justify-between rounded-[18px] border border-line bg-canvas p-6 transition hover:border-ink/30"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-base font-semibold text-ink">
                            {feedAssetLabel(pool.pythFeedId)}
                          </span>
                          <span className="rounded-full bg-[#F3F4F6] px-2.5 py-0.5 text-[11px] font-medium text-muted">
                            {isFastDemo ? "3-Min Sprint" : kind === "Weekly pool" ? "Weekly" : "Custom"}
                          </span>
                          {isFastDemo && (
                            <span className="rounded-full bg-warm-light px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-amber-900">
                              FAST DEMO
                            </span>
                          )}
                        </div>
                        <p className="mt-1 font-mono text-xs text-muted">
                          {pool.isSettled
                            ? `Settled ${formatShortTimestamp(pool.settledPublishTime)}`
                            : `Expires ${formatShortTimestamp(pool.settleTs)}`}
                        </p>
                      </div>
                      <StatusBadge phase={phase} />
                    </div>

                    {/* Mini curve card */}
                    <div className="mt-4 rounded-2xl border border-[#EEF0F3] bg-[#F8F9FB] px-4 pt-3.5 pb-2.5">
                      <div className="mb-1 flex items-start justify-between gap-3">
                        <div>
                          <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
                            {settledUsd !== null ? "ORACLE PRINT" : "CROWD MEDIAN"}
                          </p>
                          <div className="mt-0.5 flex flex-wrap items-baseline gap-2">
                            <span className="font-serif text-[28px] font-normal leading-none tabular-nums text-ink">
                              {settledUsd !== null
                                ? formatUsdNumber(settledUsd)
                                : medianUsd !== null
                                  ? formatUsdNumber(medianUsd)
                                  : "No calls"}
                            </span>
                            {settledUsd === null && diffPct !== null && (
                              <span className="font-mono text-xs font-medium text-accent">
                                {diffPct >= 0 ? "+" : ""}
                                {diffPct.toFixed(1)}% vs live
                              </span>
                            )}
                          </div>
                        </div>
                        {settledUsd !== null ? (
                          <span className="font-mono text-xs font-semibold text-accent">
                            Claim open
                          </span>
                        ) : markUsd !== null ? (
                          <span className="font-mono text-xs font-medium text-amber-700">
                            Live {formatUsdNumber(markUsd)}
                          </span>
                        ) : null}
                      </div>

                      <MiniCurveSvg
                        entries={poolEntries}
                        liveMarkUsd={markUsd}
                        settledPriceUsd={settledUsd}
                        sigmaBps={pool.sigmaBps}
                      />
                    </div>
                  </div>

                  {/* Clean footer with pot, entries, lock & settlement countdowns */}
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#F0F1F4] pt-3.5 font-mono text-xs tabular-nums text-muted">
                    <span>
                      Pot{" "}
                      <strong className="font-semibold text-ink">
                        {formatTestUsdc(pool.totalStake)} USD
                      </strong>
                    </span>
                    <span>
                      <strong className="font-semibold text-ink">
                        {pool.entryCount}
                      </strong>{" "}
                      {pool.entryCount === 1 ? "entry" : "entries"}
                    </span>
                    <div className="flex items-center gap-3">
                      <span>
                        Locks{" "}
                        <strong className="font-semibold text-ink">
                          {formatCountdown(pool.lockTs, nowMs)}
                        </strong>
                      </span>
                      <span>
                        Settles{" "}
                        <strong className="font-semibold text-ink">
                          {formatCountdown(pool.settleTs, nowMs)}
                        </strong>
                      </span>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>

          {/* Multi-asset upcoming Pyth feeds matching homepage */}
          {(filter === "open" || filter === "all") && (
            <div className="grid gap-4 sm:grid-cols-3">
              {UPCOMING_ASSETS.map((asset) => (
                <div
                  key={asset.pair}
                  className="flex flex-col justify-between rounded-[18px] border border-line bg-[#FCFCFD] p-5"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-ink/70">
                          {asset.pair}
                        </span>
                        <span className="text-muted">&middot; Weekly</span>
                      </div>
                      <span className="rounded-full bg-[#F3F4F6] px-2.5 py-0.5 text-[11px] font-medium text-muted">
                        Coming soon
                      </span>
                    </div>
                    <div className="mt-4">
                      <MiniCurveSvg
                        entries={[]}
                        liveMarkUsd={null}
                        settledPriceUsd={null}
                        sigmaBps={600}
                        compact
                      />
                    </div>
                  </div>
                  <div className="mt-4 flex items-center justify-between border-t border-[#F0F1F4] pt-3 text-xs text-muted">
                    <span>{asset.feed}</span>
                    <span className="text-[#9CA3AF]">Closer earns more</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <CreatePoolModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={loadPools}
      />
    </div>
  );
}
