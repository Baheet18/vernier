"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { ExternalLink, Info, Loader2, Plus, X } from "lucide-react";
import { SOLANA_DEVNET_FAUCET_URL } from "@/lib/config";
import { formatProtocolError } from "@/lib/pools";
import { createSelfDemoPoolWithWallet } from "@/lib/wallet-tx";

interface CreatePoolModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}

export function CreatePoolModal({
  open,
  onClose,
  onCreated,
}: CreatePoolModalProps) {
  const router = useRouter();
  const { connection } = useConnection();
  const wallet = useWallet();
  const [preset, setPreset] = useState<"demo-3m" | "weekly">("demo-3m");
  const [solBalance, setSolBalance] = useState<number | null>(null);
  const [loadingBal, setLoadingBal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadBalance = useCallback(async () => {
    if (!wallet.publicKey) {
      setSolBalance(null);
      return;
    }
    setLoadingBal(true);
    try {
      const lamports = await connection.getBalance(wallet.publicKey, "confirmed");
      setSolBalance(lamports / 1e9);
    } catch {
      setSolBalance(null);
    } finally {
      setLoadingBal(false);
    }
  }, [connection, wallet.publicKey]);

  useEffect(() => {
    if (open) {
      setError(null);
      loadBalance();
    }
  }, [open, loadBalance]);

  if (!open) return null;

  const lowSol = solBalance !== null && solBalance < 0.01;

  async function handleCreate() {
    setBusy(true);
    setError(null);
    try {
      const result = await createSelfDemoPoolWithWallet(connection, wallet, {
        preset,
      });
      onCreated();
      onClose();
      router.push(`/markets/${result.poolAddress.toBase58()}`);
    } catch (err) {
      setError(formatProtocolError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-pool-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="create-pool-title" className="text-base font-semibold text-ink">
              Open a test SOL pool on devnet
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              Mints 1,000 demo test USDC to your wallet and opens a new pool in
              one transaction.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted hover:bg-canvas hover:text-ink"
            aria-label="Close create pool dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 space-y-3">
          <button
            type="button"
            onClick={() => setPreset("demo-3m")}
            className={`w-full rounded-xl border p-3.5 text-left transition ${
              preset === "demo-3m"
                ? "border-accent bg-accent-light/30"
                : "border-line bg-canvas/40 hover:bg-canvas"
            }`}
          >
            <p className="text-sm font-semibold text-ink">3-minute demo pool</p>
            <p className="mt-0.5 text-xs text-muted">
              Entries close in 90 seconds, settles 2 minutes later. Ideal for
              trying the full enter, settle, and claim loop quickly.
            </p>
          </button>

          <button
            type="button"
            onClick={() => setPreset("weekly")}
            className={`w-full rounded-xl border p-3.5 text-left transition ${
              preset === "weekly"
                ? "border-accent bg-accent-light/30"
                : "border-line bg-canvas/40 hover:bg-canvas"
            }`}
          >
            <p className="text-sm font-semibold text-ink">Weekly SOL pool</p>
            <p className="mt-0.5 text-xs text-muted">
              Entries close in 6 days, settles in 7 days. 1.5x exact band bonus
              within 0.25 sigma.
            </p>
          </button>

          {wallet.publicKey && (
            <div className="flex items-center justify-between rounded-xl border border-line bg-canvas/60 px-3.5 py-2.5 text-xs">
              <span className="text-muted">Your devnet SOL balance</span>
              <span
                className={`font-mono font-semibold tabular-nums ${
                  lowSol ? "text-warm" : "text-ink"
                }`}
              >
                {loadingBal
                  ? "Checking..."
                  : solBalance !== null
                    ? `${solBalance.toFixed(4)} SOL`
                    : "Unavailable"}
              </span>
            </div>
          )}

          {lowSol && (
            <div className="rounded-xl border border-amber-200 bg-warm-light p-3 text-xs text-amber-950">
              <p className="font-medium">You need at least 0.01 devnet SOL</p>
              <p className="mt-1 leading-relaxed">
                Creating a pool and a test USDC mint uses roughly 0.008 SOL in
                Solana devnet account rent. Make sure your wallet is set to
                Devnet, then request free devnet SOL.
              </p>
              <a
                href={SOLANA_DEVNET_FAUCET_URL}
                target="_blank"
                rel="noreferrer"
                className="mt-1.5 inline-flex items-center gap-1 font-medium text-warm underline"
              >
                Get devnet SOL at faucet.solana.com
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          )}

          <div className="flex items-start gap-2 rounded-xl border border-line bg-canvas/40 p-3 text-[11px] leading-relaxed text-muted">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
            <p>
              Ensure Phantom or Solflare is switched to{" "}
              <strong className="font-medium text-ink">Solana Devnet</strong>{" "}
              before signing (Settings &rarr; Developer Settings &rarr; Testnet
              Mode).
            </p>
          </div>

          {error && (
            <div className="rounded-xl border border-amber-200 bg-warm-light p-3 text-xs text-amber-950">
              {error}
            </div>
          )}

          <button
            type="button"
            onClick={handleCreate}
            disabled={!wallet.publicKey || busy || lowSol}
            className="mt-2 flex w-full items-center justify-center gap-2 rounded-full bg-ink px-4 py-2.5 text-sm font-medium text-white transition hover:bg-ink/85 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {busy ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Approve in wallet &amp; confirming...
              </>
            ) : wallet.publicKey ? (
              <>
                <Plus className="h-4 w-4" />
                Initialise pool &amp; mint 1,000 test USDC
              </>
            ) : (
              "Connect wallet to open a pool"
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
