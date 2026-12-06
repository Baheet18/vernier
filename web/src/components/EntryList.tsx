"use client";

import { useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { ExternalLink } from "lucide-react";
import type { EntryAccount, PoolAccount } from "@sdk/client.ts";
import { explorerAccountUrl } from "@/lib/config";
import {
  formatSigmaPercent,
  formatTestUsdc,
  formatUsdFrom1e8,
  shortenAddress,
} from "@/lib/format";
import { computeEntrySettlementMetrics } from "@/lib/pools";

interface EntryListProps {
  pool: PoolAccount;
  entries: EntryAccount[];
}

export function EntryList({ pool, entries }: EntryListProps) {
  const { publicKey } = useWallet();
  const [tab, setTab] = useState<"entries" | "rules">("entries");
  const showSettlementCols = pool.isSettled || pool.refundEnabled;

  const rows = entries
    .map((entry) => ({
      entry,
      metrics: computeEntrySettlementMetrics(pool, entry, entries),
    }))
    .sort((a, b) => {
      if (pool.isSettled && a.metrics && b.metrics) {
        return b.metrics.closenessPct - a.metrics.closenessPct;
      }
      if (b.entry.stake !== a.entry.stake) {
        return b.entry.stake > a.entry.stake ? 1 : -1;
      }
      return 0;
    });

  return (
    <section className="pt-4">
      <div className="flex gap-7 border-b border-line">
        <button
          type="button"
          onClick={() => setTab("entries")}
          className={`border-b-2 pb-3 text-sm font-medium transition ${
            tab === "entries"
              ? "border-ink text-ink"
              : "border-transparent text-muted hover:text-ink"
          }`}
        >
          Entries ({entries.length})
        </button>
        <button
          type="button"
          onClick={() => setTab("rules")}
          className={`border-b-2 pb-3 text-sm font-medium transition ${
            tab === "rules"
              ? "border-ink text-ink"
              : "border-transparent text-muted hover:text-ink"
          }`}
        >
          Payout rules
        </button>
      </div>

      {tab === "rules" ? (
        <div className="space-y-3 py-5 text-sm leading-relaxed text-muted">
          <p className="text-ink font-medium">
            Closer earns more. 100% of staked test USDC is paid back to entrants.
          </p>
          <ul className="space-y-2 text-xs">
            <li>
              <strong className="font-mono text-ink">
                1. z = |ln(target) - ln(settlement)| / sigma
              </strong>{" "}
              (pool sigma is {formatSigmaPercent(pool.sigmaBps)}).
            </li>
            <li>
              <strong className="font-mono text-ink">
                2. score = exp(-z) * bonus
              </strong>{" "}
              ({(pool.bonusMultiplierBps / 10_000).toFixed(1)}x bonus within{" "}
              {(pool.exactBandBps / 10_000).toFixed(2)} sigma).
            </li>
            <li>
              <strong className="font-mono text-ink">
                3. payout = total_pot * (stake * score) / total_weight
              </strong>{" "}
              with 0% protocol fee in V1.
            </li>
            <li>
              <strong className="text-ink">Refund valve:</strong> If no verified
              Pyth price lands within 30 seconds of expiry, full refunds open 5
              minutes later.
            </li>
          </ul>
        </div>
      ) : rows.length === 0 ? (
        <div className="py-10 text-center text-sm text-muted">
          No wallets have entered this pool yet.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[540px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-[#F0F1F4] text-xs font-medium text-muted">
                <th className="py-3 pr-4 font-medium">Trader</th>
                <th className="py-3 pr-4 font-medium">Target</th>
                <th className="py-3 pr-4 font-medium">Stake</th>
                {showSettlementCols && (
                  <>
                    <th className="py-3 pr-4 font-medium">Closeness</th>
                    <th className="py-3 pr-4 font-medium">
                      {pool.refundEnabled ? "Refund" : "Payout"}
                    </th>
                    <th className="py-3 pr-4 font-medium">Status</th>
                  </>
                )}
                <th className="py-3 text-right font-medium">Source</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F3F4F6] font-mono">
              {rows.map(({ entry, metrics }) => {
                const isMe = publicKey ? entry.user.equals(publicKey) : false;
                const isPlugin = entry.builderCode === "PHOENIX_PLUGIN";
                return (
                  <tr
                    key={entry.address.toBase58()}
                    className={isMe ? "bg-accent-light/40" : "hover:bg-tint/60"}
                  >
                    <td className="py-3.5 pr-4">
                      <div className="flex items-center gap-2">
                        <a
                          href={explorerAccountUrl(entry.user)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-ink hover:text-royal hover:underline"
                        >
                          {shortenAddress(entry.user.toBase58(), 4)}
                          <ExternalLink className="h-3 w-3 opacity-50" />
                        </a>
                        {isMe && (
                          <span className="rounded-full bg-ink px-2 py-0.5 font-sans text-[10px] font-medium text-white">
                            You
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 pr-4 font-semibold tabular-nums text-ink">
                      {formatUsdFrom1e8(entry.targetPrice)}
                    </td>
                    <td className="py-3.5 pr-4 tabular-nums text-ink/80">
                      {formatTestUsdc(entry.stake)} test USDC
                    </td>
                    {showSettlementCols && (
                      <>
                        <td className="py-3.5 pr-4 tabular-nums">
                          {pool.refundEnabled ? (
                            <span className="text-muted">Refunded</span>
                          ) : metrics ? (
                            <span className="inline-flex items-center gap-1.5">
                              <span className="font-semibold text-ink">
                                {metrics.closenessPct.toFixed(1)}%
                              </span>
                              {metrics.inExactBand && (
                                <span className="rounded-full bg-accent-light px-1.5 py-0.5 text-[10px] font-semibold text-accent-dark">
                                  1.5x
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-muted">Pending</span>
                          )}
                        </td>
                        <td className="py-3.5 pr-4 font-semibold tabular-nums text-accent">
                          {metrics
                            ? `${formatTestUsdc(metrics.payoutBaseUnits)} test USDC`
                            : "..."}
                        </td>
                        <td className="py-3.5 pr-4 font-sans text-xs">
                          {entry.isClaimed ? (
                            <span className="font-medium text-accent">Claimed</span>
                          ) : pool.refundEnabled ? (
                            <span className="font-medium text-amber-800">Refund ready</span>
                          ) : entry.isScored ? (
                            <span className="font-medium text-ink">Scored</span>
                          ) : (
                            <span className="text-muted">Awaiting score</span>
                          )}
                        </td>
                      </>
                    )}
                    <td className="py-3.5 text-right">
                      <span
                        className={`inline-flex rounded-md px-2 py-0.5 text-[11px] font-medium ${
                          isPlugin
                            ? "bg-accent-light text-accent-dark"
                            : "bg-[#F3F4F6] text-muted"
                        }`}
                      >
                        {entry.builderCode || "DIRECT"}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
