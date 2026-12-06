"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { ArrowRight } from "lucide-react";
import type { EntryAccount, PoolAccount } from "@sdk/client.ts";
import { CreatePoolModal } from "@/components/CreatePoolModal";
import { MiniCurveSvg } from "@/components/MiniCurveSvg";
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

const UPCOMING_ASSETS = [
  { pair: "BTC / USD", feed: "Pyth BTC/USD feed" },
  { pair: "ETH / USD", feed: "Pyth ETH/USD feed" },
  { pair: "HYPE / USD", feed: "Pyth HYPE/USD feed" },
] as const;

export default function HomePage() {
  const { connection } = useConnection();
  const [pools, setPools] = useState<PoolAccount[]>([]);
  const [entries, setEntries] = useState<EntryAccount[]>([]);
  const [markUsd, setMarkUsd] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [heroCallUsd, setHeroCallUsd] = useState<number | null>(null);
  const [createSprintOpen, setCreateSprintOpen] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [poolList, entryList] = await Promise.all([
        fetchAllPools(connection),
        fetchAllEntries(connection),
      ]);
      setPools(poolList);
      setEntries(entryList);
    } catch {
      // Keep graceful empty state on transient RPC issue
    }
  }, [connection]);

  const loadMark = useCallback(async () => {
    try {
      const res = await fetch("/api/phoenix/mark");
      if (!res.ok) return;
      const data = (await res.json()) as { priceUsd?: number };
      if (typeof data.priceUsd === "number") {
        setMarkUsd(data.priceUsd);
        setHeroCallUsd((prev) =>
          prev === null ? Number((data.priceUsd! * 1.035).toFixed(2)) : prev,
        );
      }
    } catch {
      // ignore transient mark error
    }
  }, []);

  useEffect(() => {
    loadData();
    loadMark();
  }, [loadData, loadMark]);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const nowSecs = Math.floor(nowMs / 1000);

  const entriesByPool = useMemo(() => {
    const map = new Map<string, EntryAccount[]>();
    for (const e of entries) {
      const key = e.pool.toBase58();
      const list = map.get(key) ?? [];
      list.push(e);
      map.set(key, list);
    }
    return map;
  }, [entries]);

  const openPools = useMemo(() => {
    return pools.filter((p) => {
      const phase = getPoolPhase(p, nowSecs);
      return phase === "open" || phase === "locked" || phase === "settling";
    });
  }, [pools, nowSecs]);

  // Distinct active pools: Card 1 = 3-Min Sprint (FAST DEMO), Card 2 = Weekly flagship
  const openFastDemoPool = useMemo(() => {
    const fast = openPools.filter((p) => getPoolKindLabel(p) === "3-minute demo");
    return fast.find((p) => p.entryCount > 0) ?? fast[0] ?? null;
  }, [openPools]);

  const latestFastDemoPool = useMemo(() => {
    return pools.find((p) => getPoolKindLabel(p) === "3-minute demo") ?? null;
  }, [pools]);

  const openWeeklyPool = useMemo(() => {
    const weekly = openPools.filter((p) => getPoolKindLabel(p) === "Weekly pool");
    return (
      weekly.find((p) => p.entryCount > 0) ??
      weekly[0] ??
      openPools.find((p) => p !== openFastDemoPool) ??
      pools.find((p) => getPoolKindLabel(p) === "Weekly pool") ??
      null
    );
  }, [openPools, pools, openFastDemoPool]);

  const featuredPool = openWeeklyPool ?? openFastDemoPool ?? pools[0] ?? null;

  // Interactive hero precision curve domain centred around live SOL mark
  const live = markUsd ?? 67.1;
  const minAxis = Math.floor(live * 0.88);
  const maxAxis = Math.ceil(live * 1.16);
  const span = Math.max(4, maxAxis - minAxis);
  const activeCall = heroCallUsd ?? Number((live * 1.035).toFixed(2));
  const clampedCall = Math.max(minAxis + 0.5, Math.min(maxAxis - 0.5, activeCall));

  const toX = (price: number) => 24 + ((price - minAxis) / span) * 672;
  const liveX = toX(live);
  const callX = toX(clampedCall);
  const exactHalf = clampedCall * 0.015; // 0.25 * 6% sigma
  const zoneLeftX = Math.max(24, toX(clampedCall - exactHalf));
  const zoneRightX = Math.min(696, toX(clampedCall + exactHalf));

  // Smooth curve centred around live + 2.5%
  const curvePath = useMemo(() => {
    const centre = live * 1.025;
    const bw = span * 0.19;
    const pts: string[] = [];
    for (let i = 0; i <= 60; i += 1) {
      const p = minAxis + (i / 60) * span;
      const z = (p - centre) / bw;
      const y = 178 - Math.exp(-0.5 * z * z) * 114;
      const x = 24 + (i / 60) * 672;
      pts.push(`${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`);
    }
    return pts.join(" ");
  }, [live, minAxis, span]);

  const areaPath = `${curvePath} L 696 182 L 24 182 Z`;
  const axisTicks = Array.from({ length: 6 }, (_, i) =>
    Math.round(minAxis + (i / 5) * span),
  );

  const fastDemoPreviewPool = openFastDemoPool ?? latestFastDemoPool;
  const fastDemoEntries = fastDemoPreviewPool
    ? entriesByPool.get(fastDemoPreviewPool.address.toBase58()) ?? []
    : [];
  const fastDemoSignal = computePoolSignal(fastDemoEntries);

  const weeklyEntries = openWeeklyPool
    ? entriesByPool.get(openWeeklyPool.address.toBase58()) ?? []
    : [];
  const weeklySignal = computePoolSignal(weeklyEntries);

  return (
    <div className="space-y-12 pb-6">
      {/* Airy Editorial Hero */}
      <section className="mx-auto max-w-2xl pt-4 text-center sm:pt-8">
        <h1 className="font-serif text-4xl font-normal tracking-tight text-ink sm:text-[54px] sm:leading-[1.06]">
          Precision is the edge.
        </h1>
        <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-muted sm:text-[17px]">
          Stake on the exact closing price of crypto&apos;s most liquid assets.
          No leverage, no stop-outs: the closer your number lands to expiry, the
          larger your share of the pot.
        </p>
        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/markets"
            className="rounded-full bg-ink px-6 py-2.5 text-sm font-medium text-white transition hover:bg-ink/85"
          >
            Explore markets
          </Link>
          <Link
            href="/builders"
            className="rounded-full border border-[#D5D9E0] bg-canvas px-6 py-2.5 text-sm font-medium text-ink transition hover:border-ink/40 hover:bg-tint"
          >
            Explore Builder SDK
          </Link>
        </div>
      </section>

      {/* Interactive Signature Precision Curve Centrepiece */}
      <section className="mx-auto max-w-4xl rounded-[20px] border border-line bg-[#F8F9FB] p-5 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-[13px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-ink">
              {featuredPool ? feedAssetLabel(featuredPool.pythFeedId) : "SOL / USD"}
            </span>
            <span className="text-muted">&middot;</span>
            <span className="font-mono text-muted">
              {featuredPool
                ? formatShortTimestamp(featuredPool.settleTs)
                : "Weekly pool"}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-light px-2.5 py-0.5 text-xs font-medium text-accent">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              Open
            </span>
          </div>
          <div className="whitespace-nowrap font-mono tabular-nums text-muted">
            Live <strong className="text-ink">{formatUsdNumber(live)}</strong>
            {featuredPool && (
              <>
                {" "}
                &middot; Pot{" "}
                <strong className="text-ink">
                  {formatTestUsdc(featuredPool.totalStake)}{" "}
                  <span className="sm:hidden">tUSDC</span>
                  <span className="hidden sm:inline">test USDC</span>
                </strong>
              </>
            )}
          </div>
        </div>

        <div className="mt-4">
          <svg viewBox="0 0 720 214" className="w-full" role="img" aria-label="Precision pool target curve preview">
            <defs>
              <linearGradient id="heroCurveGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#64748B" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#64748B" stopOpacity="0.02" />
              </linearGradient>
              <linearGradient id="heroZoneGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#10B981" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#10B981" stopOpacity="0.06" />
              </linearGradient>
            </defs>

            <path d={areaPath} fill="url(#heroCurveGrad)" />
            <path d={curvePath} fill="none" stroke="#64748B" strokeWidth="1.75" />

            {/* Symmetrical 1.5x weight bonus band (z <= 0.25) */}
            <rect
              x={zoneLeftX}
              y={26}
              width={Math.max(18, zoneRightX - zoneLeftX)}
              height={156}
              fill="url(#heroZoneGrad)"
            />
            <text
              x={Math.max(110, Math.min(610, (zoneLeftX + zoneRightX) / 2))}
              y={19}
              textAnchor="middle"
              fill="#047857"
              fontSize="11"
              fontWeight="600"
            >
              1.5x weight bonus (z &le; 0.25)
            </text>

            {/* Live mark dashed amber line */}
            <line
              x1={liveX}
              y1={28}
              x2={liveX}
              y2={182}
              stroke="#D97706"
              strokeWidth="1.6"
              strokeDasharray="4 3"
            />
            <text
              x={Math.max(54, liveX - 8)}
              y={44}
              textAnchor="end"
              fill="#B45309"
              fontSize="11.5"
              fontWeight="600"
              className="font-mono"
            >
              Live {formatUsdNumber(live)}
            </text>

            {/* User target call line */}
            <line
              x1={callX}
              y1={26}
              x2={callX}
              y2={182}
              stroke="#059669"
              strokeWidth="2.2"
            />
            <circle
              cx={callX}
              cy={106}
              r="6"
              fill="#FFFFFF"
              stroke="#059669"
              strokeWidth="2.5"
            />
            <text
              x={callX > 540 ? callX - 10 : callX + 10}
              y={44}
              textAnchor={callX > 540 ? "end" : "start"}
              fill="#047857"
              fontSize="11.5"
              fontWeight="600"
              className="font-mono"
            >
              Your call {formatUsdNumber(clampedCall)}
            </text>

            {/* Clean axis */}
            <line x1="24" y1="182" x2="696" y2="182" stroke="#E5E7EB" strokeWidth="1" />
            {axisTicks.map((tick, idx) => (
              <text
                key={`${tick}-${idx}`}
                x={24 + (idx / 5) * 672}
                y={202}
                textAnchor={idx === 0 ? "start" : idx === 5 ? "end" : "middle"}
                fill="#6B7280"
                fontSize="12"
                className="font-mono"
              >
                ${tick}
              </text>
            ))}
          </svg>
        </div>

        {/* Interactive drag slider right under the preview curve */}
        <div className="mt-2 space-y-3 border-t border-line pt-4">
          <p className="text-xs leading-relaxed text-muted">
            Move the marker to see how proximity pays. Every cent closer to
            expiry shifts the curve in your favor.
          </p>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <input
              type="range"
              aria-label="Move target price marker"
              min={minAxis + 1}
              max={maxAxis - 1}
              step={0.1}
              value={clampedCall}
              onChange={(e) => setHeroCallUsd(Number(e.target.value))}
              className="vernier-slider w-full sm:max-w-sm"
            />
            {featuredPool && (
              <Link
                href={`/markets/${featuredPool.address.toBase58()}?target=${clampedCall.toFixed(2)}`}
                className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-royal hover:underline"
              >
                Stake on {formatUsdNumber(clampedCall)} in this pool
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            )}
          </div>
        </div>
      </section>

      {/* Open pools: 2-up active SOL cards + 3-up Coming Soon multi-asset row */}
      <section className="mx-auto max-w-4xl space-y-4">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="font-serif text-2xl font-normal text-ink">Open pools</h2>
          <Link
            href="/markets"
            className="inline-flex items-center gap-1 text-sm font-medium text-royal hover:underline"
          >
            View all markets
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {/* Active live Solana pools: Card 1 = 3-Min Sprint (FAST DEMO), Card 2 = Weekly flagship */}
        <div className="grid gap-4 sm:grid-cols-2">
          {openFastDemoPool ? (
            <Link
              href={`/markets/${openFastDemoPool.address.toBase58()}`}
              className="group flex flex-col justify-between rounded-2xl border border-line bg-canvas p-5 transition hover:border-ink/30"
            >
              <div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-ink">
                      {feedAssetLabel(openFastDemoPool.pythFeedId)}
                    </span>
                    <span className="text-muted">&middot;</span>
                    <span className="text-muted">3-Min Sprint</span>
                  </div>
                  <span className="rounded-full bg-warm-light px-2.5 py-0.5 font-mono text-[10px] font-semibold tracking-wide text-amber-900">
                    FAST DEMO
                  </span>
                </div>

                <div className="mt-3 flex items-end justify-between gap-3">
                  <div>
                    <p className="font-mono text-[10px] font-medium uppercase tracking-wider text-muted">
                      Crowd median
                    </p>
                    <p className="font-serif text-3xl font-normal tabular-nums text-ink">
                      {fastDemoSignal.weightedMedianUsd !== null
                        ? formatUsdNumber(fastDemoSignal.weightedMedianUsd)
                        : formatUsdNumber(live)}
                    </p>
                  </div>
                  <div className="w-28">
                    <MiniCurveSvg
                      entries={fastDemoEntries}
                      liveMarkUsd={markUsd}
                      settledPriceUsd={null}
                      sigmaBps={openFastDemoPool.sigmaBps}
                      compact
                    />
                  </div>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3 font-mono text-xs tabular-nums text-muted">
                <span>
                  {formatTestUsdc(openFastDemoPool.totalStake)} test USDC &middot;
                  Locks {formatCountdown(openFastDemoPool.lockTs, nowMs)}
                </span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted transition group-hover:translate-x-0.5 group-hover:text-ink" />
              </div>
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => setCreateSprintOpen(true)}
              className="group flex flex-col justify-between rounded-2xl border border-line bg-canvas p-5 text-left transition hover:border-ink/30"
            >
              <div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-ink">SOL / USD</span>
                    <span className="text-muted">&middot;</span>
                    <span className="text-muted">3-Min Sprint</span>
                  </div>
                  <span className="rounded-full bg-warm-light px-2.5 py-0.5 font-mono text-[10px] font-semibold tracking-wide text-amber-900">
                    FAST DEMO
                  </span>
                </div>

                <div className="mt-3 flex items-end justify-between gap-3">
                  <div>
                    <p className="font-mono text-[10px] font-medium uppercase tracking-wider text-muted">
                      Live spot anchor
                    </p>
                    <p className="font-serif text-3xl font-normal tabular-nums text-ink">
                      {formatUsdNumber(live)}
                    </p>
                  </div>
                  <div className="w-28">
                    <MiniCurveSvg
                      entries={fastDemoEntries}
                      liveMarkUsd={markUsd}
                      settledPriceUsd={null}
                      sigmaBps={150}
                      compact
                    />
                  </div>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3 text-xs">
                <span className="font-mono text-muted">
                  90s lock &middot; 2m settle
                </span>
                <span className="inline-flex items-center gap-1 font-medium text-royal group-hover:underline">
                  Launch 3-min sprint
                  <ArrowRight className="h-3.5 w-3.5" />
                </span>
              </div>
            </button>
          )}

          {openWeeklyPool ? (
            <Link
              href={`/markets/${openWeeklyPool.address.toBase58()}`}
              className="group flex flex-col justify-between rounded-2xl border border-line bg-canvas p-5 transition hover:border-ink/30"
            >
              <div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-ink">
                      {feedAssetLabel(openWeeklyPool.pythFeedId)}
                    </span>
                    <span className="text-muted">&middot;</span>
                    <span className="text-muted">Weekly</span>
                  </div>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-light px-2.5 py-0.5 text-[11px] font-medium text-accent">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    Open
                  </span>
                </div>

                <div className="mt-3 flex items-end justify-between gap-3">
                  <div>
                    <p className="font-mono text-[10px] font-medium uppercase tracking-wider text-muted">
                      Crowd median
                    </p>
                    <p className="font-serif text-3xl font-normal tabular-nums text-ink">
                      {weeklySignal.weightedMedianUsd !== null
                        ? formatUsdNumber(weeklySignal.weightedMedianUsd)
                        : formatUsdNumber(live)}
                    </p>
                  </div>
                  <div className="w-28">
                    <MiniCurveSvg
                      entries={weeklyEntries}
                      liveMarkUsd={markUsd}
                      settledPriceUsd={null}
                      sigmaBps={openWeeklyPool.sigmaBps}
                      compact
                    />
                  </div>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3 font-mono text-xs tabular-nums text-muted">
                <span>
                  {formatTestUsdc(openWeeklyPool.totalStake)} test USDC &middot;
                  Locks {formatCountdown(openWeeklyPool.lockTs, nowMs)}
                </span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted transition group-hover:translate-x-0.5 group-hover:text-ink" />
              </div>
            </Link>
          ) : (
            <Link
              href="/markets"
              className="group flex flex-col justify-between rounded-2xl border border-line bg-canvas p-5 transition hover:border-ink/30"
            >
              <div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-ink">SOL / USD</span>
                    <span className="text-muted">&middot; Weekly</span>
                  </div>
                  <span className="h-2 w-2 rounded-full bg-emerald-500" />
                </div>
                <div className="mt-3">
                  <p className="font-mono text-[10px] font-medium uppercase tracking-wider text-muted">
                    Crowd median
                  </p>
                  <p className="font-serif text-3xl font-normal tabular-nums text-ink">
                    {formatUsdNumber(live)}
                  </p>
                </div>
              </div>
              <div className="mt-4 border-t border-line pt-3 font-mono text-xs text-muted">
                Loading devnet pool...
              </div>
            </Link>
          )}
        </div>

        {/* Upcoming multi-asset Pyth feeds */}
        <div className="grid gap-4 sm:grid-cols-3">
          {UPCOMING_ASSETS.map((asset) => (
            <div
              key={asset.pair}
              className="flex flex-col justify-between rounded-2xl border border-line bg-[#FCFCFD] p-5"
            >
              <div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-ink/70">
                      {asset.pair}
                    </span>
                    <span className="text-muted">&middot; Weekly</span>
                  </div>
                  <span className="rounded-full bg-tint px-2 py-0.5 text-[11px] font-medium text-muted">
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
              <p className="mt-4 border-t border-line pt-3 text-xs text-muted">
                {asset.feed}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Bottom Dark Contrast CTA Banner (Public.com rhythm) */}
      <section className="mx-auto max-w-4xl rounded-[22px] bg-ink px-6 py-8 text-white sm:px-9 sm:py-9">
        <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
          <div className="max-w-lg space-y-2.5">
            <h2 className="font-serif text-2xl font-normal leading-tight text-white sm:text-[30px]">
              Built to plug into any venue, wallet, or blog post.
            </h2>
            <p className="text-sm leading-relaxed text-[#9CA3AF]">
              Embed live precision pools inside perp order tickets, wallets, or
              research posts&mdash;and earn programmatic fee share every time
              your users lock a target.
            </p>
            <div className="pt-2">
              <Link
                href="/builders"
                className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-medium text-ink transition hover:bg-white/90"
              >
                Explore Builder SDK
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>

          <div className="shrink-0 rounded-2xl border border-[#232A36] bg-[#12161D] px-4 py-3.5 text-xs">
            <p className="text-[11px] text-[#8B95A5]">Example embed</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 font-mono">
              <span className="text-white">SOL-PERP Long</span>
              <span className="text-[#6B7280]">&middot;</span>
              <span className="text-[#D1D5DB]">TP $72.50</span>
              <span className="rounded-md bg-emerald-500/20 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                PHOENIX_PLUGIN
              </span>
            </div>
          </div>
        </div>
      </section>

      <CreatePoolModal
        open={createSprintOpen}
        onClose={() => setCreateSprintOpen(false)}
        onCreated={loadData}
      />
    </div>
  );
}
