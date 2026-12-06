"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { ExternalLink, RefreshCw } from "lucide-react";
import type { EntryAccount, PoolAccount } from "@sdk/client.ts";
import { explorerAccountUrl } from "@/lib/config";
import {
  formatTestUsdc,
  formatUsdFrom1e8,
  shortenAddress,
} from "@/lib/format";
import {
  computeEntrySettlementMetrics,
  fetchAllEntries,
  fetchAllPools,
} from "@/lib/pools";

interface TraderLeaderboardRow {
  wallet: string;
  settledPools: number;
  avgClosenessPct: number;
  avgZ: number;
  exactBandHits: number;
  totalStaked: bigint;
  totalPayout: bigint;
}

export default function LeaderboardPage() {
  const { connection } = useConnection();
  const { publicKey } = useWallet();

  const [pools, setPools] = useState<PoolAccount[]>([]);
  const [entries, setEntries] = useState<EntryAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [allPools, allEntries] = await Promise.all([
        fetchAllPools(connection),
        fetchAllEntries(connection),
      ]);
      setPools(allPools);
      setEntries(allEntries);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not load leaderboard data from Solana devnet.",
      );
    } finally {
      setLoading(false);
    }
  }, [connection]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const { rankedTraders, settledPoolCount, settledVolume, activeEntriesList } =
    useMemo(() => {
      const poolMap = new Map<string, PoolAccount>();
      for (const p of pools) poolMap.set(p.address.toBase58(), p);

      const entriesByPool = new Map<string, EntryAccount[]>();
      for (const e of entries) {
        const key = e.pool.toBase58();
        const list = entriesByPool.get(key) ?? [];
        list.push(e);
        entriesByPool.set(key, list);
      }

      const settledPools = pools.filter(
        (p) => p.isSettled && p.settledPrice > 0n,
      );
      const volume = settledPools.reduce((sum, p) => sum + p.totalStake, 0n);

      const agg = new Map<
        string,
        {
          count: number;
          closenessSum: number;
          zSum: number;
          exactHits: number;
          staked: bigint;
          payout: bigint;
        }
      >();

      for (const pool of settledPools) {
        const poolEntries = entriesByPool.get(pool.address.toBase58()) ?? [];
        for (const entry of poolEntries) {
          const metrics = computeEntrySettlementMetrics(
            pool,
            entry,
            poolEntries,
          );
          if (!metrics || metrics.isRefund) continue;
          const key = entry.user.toBase58();
          const prev = agg.get(key) ?? {
            count: 0,
            closenessSum: 0,
            zSum: 0,
            exactHits: 0,
            staked: 0n,
            payout: 0n,
          };
          prev.count += 1;
          prev.closenessSum += metrics.closenessPct;
          prev.zSum += metrics.zNumber;
          if (metrics.inExactBand) prev.exactHits += 1;
          prev.staked += entry.stake;
          prev.payout += metrics.payoutBaseUnits;
          agg.set(key, prev);
        }
      }

      const rows: TraderLeaderboardRow[] = Array.from(agg.entries())
        .map(([wallet, s]) => ({
          wallet,
          settledPools: s.count,
          avgClosenessPct: s.closenessSum / s.count,
          avgZ: s.zSum / s.count,
          exactBandHits: s.exactHits,
          totalStaked: s.staked,
          totalPayout: s.payout,
        }))
        .sort((a, b) => {
          if (b.avgClosenessPct !== a.avgClosenessPct) {
            return b.avgClosenessPct - a.avgClosenessPct;
          }
          if (a.avgZ !== b.avgZ) return a.avgZ - b.avgZ;
          return b.settledPools - a.settledPools;
        });

      const activeList = entries
        .map((entry) => ({
          entry,
          pool: poolMap.get(entry.pool.toBase58()) ?? null,
        }))
        .filter(
          (item) =>
            item.pool && !item.pool.isSettled && !item.pool.refundEnabled,
        )
        .sort((a, b) => (b.entry.stake > a.entry.stake ? 1 : -1));

      return {
        rankedTraders: rows,
        settledPoolCount: settledPools.length,
        settledVolume: volume,
        activeEntriesList: activeList,
      };
    }, [pools, entries]);

  const trimmedQuery = query.trim().toLowerCase();
  const visibleRanked = useMemo(() => {
    if (!trimmedQuery) return rankedTraders;
    return rankedTraders.filter((r) =>
      r.wallet.toLowerCase().includes(trimmedQuery),
    );
  }, [rankedTraders, trimmedQuery]);

  const visibleActive = useMemo(() => {
    if (!trimmedQuery) return activeEntriesList;
    return activeEntriesList.filter((item) =>
      item.entry.user.toBase58().toLowerCase().includes(trimmedQuery),
    );
  }, [activeEntriesList, trimmedQuery]);

  return (
    <div className="space-y-6">
      {/* Header row with hairline-separated editorial stats */}
      <div className="flex flex-col gap-5 border-b border-line pb-6 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="font-serif text-4xl font-normal tracking-tight text-ink">
            Leaderboard
          </h1>
          <p className="mt-1.5 text-sm text-muted">
            Traders ranked by average closeness across settled pools. Closer
            earns more.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-6 sm:gap-8">
          <div>
            <p className="font-serif text-2xl font-normal tabular-nums text-ink">
              {loading ? "..." : settledPoolCount}
            </p>
            <p className="text-xs text-muted">Settled pools</p>
          </div>
          <div className="border-l border-line pl-6 sm:pl-8">
            <p className="font-serif text-2xl font-normal tabular-nums text-ink">
              {loading ? "..." : rankedTraders.length}
            </p>
            <p className="text-xs text-muted">Ranked wallets</p>
          </div>
          <div className="border-l border-line pl-6 sm:pl-8">
            <p className="font-serif text-2xl font-normal tabular-nums text-ink">
              {loading ? "..." : formatTestUsdc(settledVolume, 0)}
            </p>
            <p className="text-xs text-muted">test USDC settled</p>
          </div>
        </div>
      </div>

      {/* Filter & search toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-ink px-4 py-1.5 text-xs font-medium text-white">
            All pools
          </span>
          <span className="rounded-full border border-line bg-tint px-4 py-1.5 text-xs font-medium text-ink">
            SOL / USD
          </span>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search wallet address..."
            className="w-full rounded-full border border-[#D5D9E0] bg-canvas px-4 py-1.5 font-mono text-xs text-ink placeholder:text-muted/70 focus:border-ink focus:outline-none sm:w-64"
          />
          <button
            type="button"
            onClick={loadData}
            className="rounded-full border border-line bg-canvas p-2 text-muted hover:text-ink"
            aria-label="Refresh leaderboard"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl border border-amber-200 bg-warm-light p-4 text-sm text-amber-950">
          {error}
        </div>
      )}

      {/* Main unified rankings table card */}
      <section className="overflow-hidden rounded-[18px] border border-line bg-canvas">
        {loading ? (
          <div className="p-6">
            <div className="h-36 animate-pulse rounded-xl bg-tint" />
          </div>
        ) : visibleRanked.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="font-serif text-xl text-ink">
              {trimmedQuery
                ? "No settled wallet matches that search"
                : "No pools have settled on devnet yet"}
            </p>
            <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-muted">
              Rankings populate automatically as soon as devnet pools settle via
              the Pyth Oracle script.
            </p>
            <Link
              href="/markets"
              className="mt-4 inline-flex items-center rounded-full bg-ink px-5 py-2 text-xs font-medium text-white hover:bg-ink/85"
            >
              Explore open markets
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-sm">
              <thead>
                <tr className="border-b border-line bg-[#FAFAFB] text-[11px] uppercase tracking-wider text-muted">
                  <th className="w-16 px-6 py-3.5 font-medium">#</th>
                  <th className="px-4 py-3.5 font-medium">Trader</th>
                  <th className="px-4 py-3.5 font-medium">Avg closeness</th>
                  <th className="px-4 py-3.5 font-medium">Avg distance</th>
                  <th className="px-4 py-3.5 font-medium">1.5x exact hits</th>
                  <th className="px-4 py-3.5 font-medium">Pools</th>
                  <th className="px-6 py-3.5 text-right font-medium">
                    Total won
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F3F4F6] font-mono text-[13px]">
                {visibleRanked.map((row, index) => {
                  const isMe = publicKey
                    ? row.wallet === publicKey.toBase58()
                    : false;
                  const topThree = index < 3;
                  return (
                    <tr
                      key={row.wallet}
                      className={isMe ? "bg-accent-light/40" : "hover:bg-tint/60"}
                    >
                      <td
                        className={`px-6 py-4 font-semibold ${
                          topThree ? "text-ink" : "text-muted"
                        }`}
                      >
                        {String(index + 1).padStart(2, "0")}
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex items-center gap-2.5">
                          <span
                            className={`inline-flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-semibold ${
                              topThree
                                ? "bg-accent-light text-accent-dark"
                                : "bg-[#F3F4F6] text-muted"
                            }`}
                          >
                            {row.wallet.slice(0, 2)}
                          </span>
                          <a
                            href={explorerAccountUrl(row.wallet)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-ink hover:text-royal hover:underline"
                          >
                            {shortenAddress(row.wallet, 5)}
                            <ExternalLink className="h-3 w-3 opacity-50" />
                          </a>
                          {isMe && (
                            <span className="rounded-full bg-ink px-2 py-0.5 font-sans text-[10px] font-medium text-white">
                              You
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-4 tabular-nums">
                        <div className="flex items-center gap-2.5">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                              row.avgClosenessPct >= 80
                                ? "bg-accent-light text-accent-dark"
                                : "bg-[#F3F4F6] text-ink/80"
                            }`}
                          >
                            {row.avgClosenessPct.toFixed(1)}%
                          </span>
                          <span className="hidden h-1.5 w-24 overflow-hidden rounded-full bg-[#EEF0F3] sm:inline-block">
                            <span
                              className="block h-full rounded-full bg-accent"
                              style={{
                                width: `${Math.min(100, Math.max(4, row.avgClosenessPct))}%`,
                              }}
                            />
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-4 tabular-nums text-ink/80">
                        {row.avgZ.toFixed(2)} sigma
                      </td>
                      <td className="px-4 py-4 tabular-nums text-ink">
                        {row.exactBandHits}
                      </td>
                      <td className="px-4 py-4 tabular-nums text-muted">
                        {row.settledPools}
                      </td>
                      <td className="px-6 py-4 text-right font-semibold tabular-nums text-ink">
                        {formatTestUsdc(row.totalPayout)} test USDC
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Active devnet entries awaiting settlement */}
      {visibleActive.length > 0 && (
        <section className="overflow-hidden rounded-[18px] border border-line bg-canvas">
          <div className="border-b border-line bg-[#FAFAFB] px-6 py-4">
            <h2 className="text-sm font-semibold text-ink">
              Active devnet entries awaiting settlement ({visibleActive.length})
            </h2>
            <p className="text-xs text-muted">
              Live on-chain targets that will enter the closeness rankings once
              their pools settle.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-[13px]">
              <thead>
                <tr className="border-b border-line text-[11px] uppercase tracking-wider text-muted">
                  <th className="px-6 py-3 font-medium">Trader</th>
                  <th className="px-4 py-3 font-medium">Pool</th>
                  <th className="px-4 py-3 font-medium">Target</th>
                  <th className="px-4 py-3 font-medium">Stake</th>
                  <th className="px-6 py-3 text-right font-medium">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F3F4F6] font-mono">
                {visibleActive.map(({ entry, pool }) => (
                  <tr
                    key={entry.address.toBase58()}
                    className="hover:bg-tint/60"
                  >
                    <td className="px-6 py-3.5 text-ink">
                      {shortenAddress(entry.user.toBase58(), 5)}
                    </td>
                    <td className="px-4 py-3.5">
                      {pool && (
                        <Link
                          href={`/markets/${pool.address.toBase58()}`}
                          className="text-royal hover:underline"
                        >
                          {shortenAddress(pool.address.toBase58(), 5)}
                        </Link>
                      )}
                    </td>
                    <td className="px-4 py-3.5 font-semibold tabular-nums text-ink">
                      {formatUsdFrom1e8(entry.targetPrice)}
                    </td>
                    <td className="px-4 py-3.5 tabular-nums text-ink/80">
                      {formatTestUsdc(entry.stake)} test USDC
                    </td>
                    <td className="px-6 py-3.5 text-right">
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                          entry.builderCode === "PHOENIX_PLUGIN"
                            ? "bg-accent-light text-accent-dark"
                            : "bg-[#F3F4F6] text-muted"
                        }`}
                      >
                        {entry.builderCode || "DIRECT"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
