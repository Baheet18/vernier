"use client";

import { useMemo, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RotateCcw,
  Terminal,
} from "lucide-react";
import type { EntryAccount, PoolAccount } from "@sdk/client.ts";
import { explorerTxUrl } from "@/lib/config";
import {
  formatTestUsdc,
  formatUsdFrom1e8,
  formatUtcTimestamp,
} from "@/lib/format";
import {
  computeEntrySettlementMetrics,
  formatProtocolError,
  getPoolPhase,
} from "@/lib/pools";
import {
  claimWithWallet,
  enableRefundWithWallet,
  scoreEntriesWithWallet,
} from "@/lib/wallet-tx";

interface SettlementPanelProps {
  pool: PoolAccount;
  entries: EntryAccount[];
  nowMs: number;
  onUpdated: () => void;
}

export function SettlementPanel({
  pool,
  entries,
  nowMs,
  onUpdated,
}: SettlementPanelProps) {
  const { connection } = useConnection();
  const wallet = useWallet();
  const { publicKey } = wallet;

  const [busy, setBusy] = useState<"score" | "claim" | "refund" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [txSig, setTxSig] = useState<string | null>(null);

  const nowSecs = Math.floor(nowMs / 1000);
  const phase = getPoolPhase(pool, nowSecs);

  const myEntry = useMemo(() => {
    if (!publicKey) return null;
    return entries.find((e) => e.user.equals(publicKey)) ?? null;
  }, [entries, publicKey]);

  const myMetrics = useMemo(() => {
    if (!myEntry) return null;
    return computeEntrySettlementMetrics(pool, myEntry, entries);
  }, [pool, myEntry, entries]);

  async function handleScoreAll() {
    setBusy("score");
    setError(null);
    setTxSig(null);
    try {
      const sigs = await scoreEntriesWithWallet(connection, wallet, pool, entries);
      if (sigs.length > 0) setTxSig(sigs[sigs.length - 1]!);
      onUpdated();
    } catch (err) {
      setError(formatProtocolError(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleClaim() {
    setBusy("claim");
    setError(null);
    setTxSig(null);
    try {
      const sig = await claimWithWallet(connection, wallet, pool);
      setTxSig(sig);
      onUpdated();
    } catch (err) {
      setError(formatProtocolError(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleEnableRefund() {
    setBusy("refund");
    setError(null);
    setTxSig(null);
    try {
      const sig = await enableRefundWithWallet(connection, wallet, pool);
      setTxSig(sig);
      onUpdated();
    } catch (err) {
      setError(formatProtocolError(err));
    } finally {
      setBusy(null);
    }
  }

  if (phase === "open") return null;

  return (
    <section className="rounded-[18px] border border-line bg-tint/60 p-5">
      {pool.isSettled && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-accent-light text-accent">
                <Award className="h-4 w-4" />
              </div>
              <div>
                <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
                  ORACLE PRINT
                </p>
                <p className="font-serif text-2xl font-normal text-ink">
                  {formatUsdFrom1e8(pool.settledPrice)}
                </p>
              </div>
            </div>
            <p className="font-mono text-xs text-muted">
              Published {formatUtcTimestamp(pool.settledPublishTime)}
            </p>
          </div>

          {pool.scoredCount < pool.entryCount && (
            <div className="flex flex-col gap-3 rounded-xl border border-line bg-canvas p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-xs text-muted">
                <p className="font-medium text-ink">
                  Scoring {pool.scoredCount} of {pool.entryCount} entries
                </p>
                <p className="mt-0.5">
                  Every entry must be scored on chain before claims open.
                </p>
              </div>
              <button
                type="button"
                onClick={handleScoreAll}
                disabled={!publicKey || busy !== null}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full bg-ink px-4 py-2 text-xs font-medium text-white hover:bg-ink/85 disabled:opacity-45"
              >
                {busy === "score" && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                Score remaining entries
              </button>
            </div>
          )}

          {myEntry && myMetrics && (
            <div className="flex flex-col gap-4 rounded-xl border border-line bg-canvas p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-6 text-xs">
                <div>
                  <p className="text-muted">Your closeness</p>
                  <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-ink">
                    {myMetrics.closenessPct.toFixed(1)}%{" "}
                    <span className="font-normal text-muted">
                      (z={myMetrics.zNumber.toFixed(2)})
                    </span>
                  </p>
                </div>
                <div>
                  <p className="text-muted">Your payout</p>
                  <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-accent">
                    {formatTestUsdc(myMetrics.payoutBaseUnits)} test USDC
                  </p>
                </div>
                {myMetrics.inExactBand && (
                  <span className="rounded-full bg-accent-light px-2.5 py-0.5 text-xs font-medium text-accent-dark">
                    1.5x exact bonus
                  </span>
                )}
              </div>

              {myEntry.isClaimed ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-light px-4 py-2 text-xs font-semibold text-accent-dark">
                  <CheckCircle2 className="h-4 w-4" />
                  Claimed
                </span>
              ) : (
                <button
                  type="button"
                  onClick={handleClaim}
                  disabled={
                    !publicKey ||
                    busy !== null ||
                    pool.scoredCount < pool.entryCount
                  }
                  className="inline-flex items-center justify-center gap-2 rounded-full bg-ink px-5 py-2.5 text-sm font-medium text-white hover:bg-ink/85 disabled:opacity-45"
                >
                  {busy === "claim" && (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  )}
                  {myMetrics.isRefund ? "Claim refund" : "Claim payout"}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {pool.refundEnabled && (
        <div className="space-y-4">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-warm-light text-warm">
              <RotateCcw className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-ink">
                Refund path is open
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                No Pyth Oracle print landed inside the 30 second settlement
                window. Every wallet receives its full test USDC stake back.
              </p>
            </div>
          </div>

          {myEntry && (
            <div className="flex flex-col gap-3 rounded-xl border border-line bg-canvas p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-sm">
                <span className="text-muted">Refundable stake: </span>
                <strong className="font-mono text-ink">
                  {formatTestUsdc(myEntry.stake)} test USDC
                </strong>
              </div>
              {myEntry.isClaimed ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-light px-4 py-2 text-xs font-semibold text-accent-dark">
                  <CheckCircle2 className="h-4 w-4" />
                  Refund claimed
                </span>
              ) : (
                <button
                  type="button"
                  onClick={handleClaim}
                  disabled={!publicKey || busy !== null}
                  className="inline-flex items-center justify-center gap-2 rounded-full bg-ink px-5 py-2 text-xs font-semibold text-white hover:bg-ink/85 disabled:opacity-45"
                >
                  {busy === "claim" && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  )}
                  Claim full refund
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {phase === "refund_ready" && (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-warm-light text-warm">
              <AlertTriangle className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-ink">
                Refund path is open
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                The 30 second settlement window passed over 5 minutes ago.
                Anyone can open full refunds on chain.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleEnableRefund}
            disabled={!publicKey || busy !== null}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full bg-ink px-5 py-2.5 text-xs font-semibold text-white hover:bg-ink/85 disabled:opacity-45"
          >
            {busy === "refund" && (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            )}
            {publicKey ? "Enable refund" : "Connect wallet to enable refund"}
          </button>
        </div>
      )}

      {(phase === "locked" ||
        phase === "settling" ||
        phase === "awaiting_refund") && (
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-canvas text-muted border border-line">
            <Terminal className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1 space-y-1.5">
            <h2 className="text-sm font-semibold text-ink">
              {phase === "locked"
                ? "Locked, awaiting Pyth Oracle settlement"
                : phase === "settling"
                  ? "Settlement window is open"
                  : "Settlement window passed, refund opens shortly"}
            </h2>
            <p className="text-xs leading-relaxed text-muted">
              Settlement runs via the server-side script so{" "}
              <code className="rounded bg-canvas px-1 py-0.5 font-mono text-ink">
                PYTH_API_KEY
              </code>{" "}
              never touches browser code.
            </p>
            <div className="overflow-x-auto rounded-xl border border-line bg-canvas px-3 py-2 font-mono text-[11px] text-ink">
              PYTH_API_KEY=... npm run settle -- {pool.address.toBase58()}
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="mt-4 rounded-xl border border-amber-200 bg-warm-light p-3 text-xs font-medium text-amber-950">
          {error}
        </div>
      )}

      {txSig && (
        <div className="mt-4 rounded-xl border border-emerald-200 bg-accent-light p-3 text-xs text-emerald-950">
          Transaction confirmed.{" "}
          <a
            href={explorerTxUrl(txSig)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-mono underline"
          >
            View on Solana Explorer
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      )}
    </section>
  );
}
