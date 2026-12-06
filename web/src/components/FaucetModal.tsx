"use client";

import { useCallback, useEffect, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { PublicKey, Transaction } from "@solana/web3.js";
import { AlertCircle, CheckCircle2, Coins, ExternalLink, Info, Loader2, X } from "lucide-react";
import {
  DEFAULT_TEST_USDC_MINT,
  SOLANA_DEVNET_FAUCET_URL,
  explorerAccountUrl,
  explorerTxUrl,
} from "@/lib/config";
import { formatTestUsdc, shortenAddress } from "@/lib/format";
import {
  fetchWalletBalances,
  sendAndConfirmRawTransaction,
} from "@/lib/wallet-tx";

interface FaucetModalProps {
  open: boolean;
  onClose: () => void;
  mintAddress?: string;
  onMinted?: () => void;
}

export function FaucetModal({
  open,
  onClose,
  mintAddress = DEFAULT_TEST_USDC_MINT,
  onMinted,
}: FaucetModalProps) {
  const { connection } = useConnection();
  const { publicKey, signTransaction, sendTransaction } = useWallet();
  const { setVisible: setWalletModalVisible } = useWalletModal();

  const [solBalance, setSolBalance] = useState<number | null>(null);
  const [usdcBalance, setUsdcBalance] = useState<bigint | null>(null);
  const [loadingBalances, setLoadingBalances] = useState(false);
  const [minting, setMinting] = useState(false);
  const [txSig, setTxSig] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadBalances = useCallback(async () => {
    if (!publicKey) return;
    setLoadingBalances(true);
    try {
      const bal = await fetchWalletBalances(
        connection,
        publicKey,
        new PublicKey(mintAddress),
      );
      setSolBalance(bal.sol);
      setUsdcBalance(bal.testUsdcBaseUnits);
    } catch {
      // Keep previous balances
    } finally {
      setLoadingBalances(false);
    }
  }, [connection, publicKey, mintAddress]);

  useEffect(() => {
    if (open && publicKey) {
      loadBalances();
      setError(null);
      setMessage(null);
      setTxSig(null);
    }
  }, [open, publicKey, loadBalances]);

  if (!open) return null;

  async function handleMint() {
    if (!publicKey) {
      setError("Connect Phantom or Solflare on devnet first.");
      return;
    }
    setMinting(true);
    setError(null);
    setMessage(null);
    setTxSig(null);

    try {
      const res = await fetch("/api/faucet", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          wallet: publicKey.toBase58(),
          mint: mintAddress,
          amount: 100,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        signature?: string;
        partiallySignedTx?: string;
        amountFormatted?: string;
        error?: string;
        hint?: string;
      };

      if (!res.ok) {
        setError(data.hint ? `${data.error} ${data.hint}` : data.error || "Faucet request failed.");
        return;
      }

      if (data.signature) {
        setTxSig(data.signature);
        setMessage(`Minted ${data.amountFormatted || "100.00"} test USDC to your wallet.`);
        await loadBalances();
        onMinted?.();
        return;
      }

      if (data.partiallySignedTx && (signTransaction || sendTransaction)) {
        const tx = Transaction.from(Buffer.from(data.partiallySignedTx, "base64"));
        const latest = await connection.getLatestBlockhash("confirmed");
        let sig: string;
        if (signTransaction) {
          const signed = await signTransaction(tx);
          sig = await sendAndConfirmRawTransaction(
            connection,
            signed.serialize(),
            latest.lastValidBlockHeight,
          );
        } else {
          sig = await sendTransaction!(tx, connection);
        }
        setTxSig(sig);
        setMessage(`Minted ${data.amountFormatted || "100.00"} test USDC to your wallet.`);
        await loadBalances();
        onMinted?.();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not mint test USDC.");
    } finally {
      setMinting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="faucet-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent-light text-accent">
              <Coins className="h-5 w-5" />
            </div>
            <div>
              <h2 id="faucet-title" className="text-base font-semibold text-ink">
                Test USDC Faucet
              </h2>
              <p className="text-xs text-muted">Solana devnet demo token only</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted hover:bg-canvas hover:text-ink"
            aria-label="Close faucet dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 space-y-4">
          {!publicKey && (
            <div className="rounded-xl border border-amber-200 bg-warm-light p-3.5 text-xs text-amber-950">
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <div>
                  <p className="font-semibold">
                    Connect a Solana Devnet wallet first
                  </p>
                  <p className="mt-1 leading-relaxed text-amber-900">
                    Connect Phantom or Solflare on Solana Devnet to mint demo
                    test USDC. If your SOL balance is 0, grab free Devnet SOL
                    for gas below.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      setWalletModalVisible(true);
                    }}
                    className="mt-2.5 rounded-full bg-ink px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-ink/85"
                  >
                    Connect wallet
                  </button>
                </div>
              </div>
            </div>
          )}

          {publicKey && solBalance !== null && solBalance === 0 && (
            <div className="rounded-xl border border-amber-200 bg-warm-light p-3 text-xs text-amber-950">
              <p className="font-semibold">0 Devnet SOL detected for gas</p>
              <p className="mt-1 leading-relaxed text-amber-900">
                Top up free Devnet SOL before submitting transactions:{" "}
                <a
                  href={SOLANA_DEVNET_FAUCET_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium underline"
                >
                  faucet.solana.com
                  <ExternalLink className="h-3 w-3" />
                </a>
              </p>
            </div>
          )}

          <div className="rounded-xl border border-line bg-canvas/70 p-3.5 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-muted">Connected wallet</span>
              <span className="font-mono text-xs text-ink">
                {publicKey ? shortenAddress(publicKey.toBase58(), 5) : "Not connected"}
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <span className="text-muted">Test USDC mint</span>
              <a
                href={explorerAccountUrl(mintAddress)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-xs text-accent hover:underline"
              >
                {shortenAddress(mintAddress, 5)}
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            {publicKey && (
              <div className="mt-3 grid grid-cols-2 gap-2 border-t border-line pt-3">
                <div>
                  <p className="text-[11px] uppercase tracking-wide text-muted">
                    Test USDC balance
                  </p>
                  <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-ink">
                    {loadingBalances || usdcBalance === null
                      ? "..."
                      : `${formatTestUsdc(usdcBalance)} test USDC`}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] uppercase tracking-wide text-muted">
                    Devnet SOL
                  </p>
                  <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-ink">
                    {loadingBalances || solBalance === null
                      ? "..."
                      : `${solBalance.toFixed(4)} SOL`}
                  </p>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleMint}
            disabled={!publicKey || minting}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-ink px-4 py-2.5 text-sm font-medium text-white transition hover:bg-ink/85 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {minting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Minting 100 test USDC...
              </>
            ) : (
              <>
                <Coins className="h-4 w-4" />
                Mint 100 test USDC
              </>
            )}
          </button>

          {message && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
              <div className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                <div>
                  <p className="font-medium">{message}</p>
                  {txSig && (
                    <a
                      href={explorerTxUrl(txSig)}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1 inline-flex items-center gap-1 font-mono text-emerald-800 underline"
                    >
                      View transaction on Solana Explorer
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-amber-200 bg-warm-light p-3 text-xs text-amber-950">
              {error}
            </div>
          )}

          <div className="rounded-xl border border-line bg-canvas/50 p-3.5 text-xs leading-relaxed text-muted">
            <div className="flex items-start gap-2">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
              <div className="space-y-2">
                <p>
                  <strong className="font-medium text-ink">Need devnet SOL?</strong>{" "}
                  Each pool entry needs roughly 0.002 devnet SOL for entry account rent
                  and transaction fees. The public RPC airdrop is rate-limited, so top
                  up your wallet at the official Solana faucet.
                </p>
                <a
                  href={SOLANA_DEVNET_FAUCET_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
                >
                  Get devnet SOL at faucet.solana.com
                  <ExternalLink className="h-3 w-3" />
                </a>
                <p className="text-[11px] text-muted">
                  Test USDC is a 6-decimal SPL token created for this devnet demo. It
                  is not Circle USDC and has no cash value.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
