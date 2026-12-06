"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { AlertCircle, ExternalLink, Menu, X } from "lucide-react";
import {
  PRECISION_POOLS_PROGRAM_ID,
  SOLANA_DEVNET_FAUCET_URL,
  explorerAccountUrl,
} from "@/lib/config";
import { FaucetModal } from "./FaucetModal";
import { VernierLogo } from "./VernierLogo";

const WalletMultiButton = dynamic(
  async () =>
    (await import("@solana/wallet-adapter-react-ui")).WalletMultiButton,
  {
    ssr: false,
    loading: () => (
      <div className="h-9 w-[134px] animate-pulse rounded-full bg-tint" />
    ),
  },
);

const NAV_ITEMS = [
  { href: "/markets", label: "Markets" },
  { href: "/leaderboard", label: "Leaderboard" },
  { href: "/builders", label: "Builders" },
];

export function Navbar() {
  const pathname = usePathname();
  const { publicKey } = useWallet();
  const { setVisible: setWalletModalVisible } = useWalletModal();
  const [faucetOpen, setFaucetOpen] = useState(false);
  const [faucetNoticeOpen, setFaucetNoticeOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    if (publicKey) setFaucetNoticeOpen(false);
  }, [publicKey]);

  useEffect(() => {
    if (!faucetNoticeOpen) return;
    const timer = setTimeout(() => setFaucetNoticeOpen(false), 12_000);
    return () => clearTimeout(timer);
  }, [faucetNoticeOpen]);

  function handleFaucetClick() {
    if (!publicKey) {
      setFaucetNoticeOpen(true);
      return;
    }
    setFaucetNoticeOpen(false);
    setFaucetOpen(true);
  }

  function isNavActive(href: string): boolean {
    if (href === "/markets") {
      return pathname.startsWith("/markets") || pathname.startsWith("/pools");
    }
    if (href === "/builders") {
      return (
        pathname.startsWith("/builders") ||
        pathname.startsWith("/venues") ||
        pathname.startsWith("/phoenix")
      );
    }
    return pathname.startsWith(href);
  }

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-line bg-canvas/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1180px] items-center justify-between gap-4 px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5 text-ink">
            <VernierLogo className="h-5 w-6" />
            <span className="text-[18px] font-semibold tracking-tight">
              Vernier
            </span>
          </Link>

          <nav
            className="hidden h-full items-center gap-8 md:flex"
            aria-label="Main"
          >
            {NAV_ITEMS.map((item) => {
              const active = isNavActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex h-full items-center border-b-2 text-sm font-medium transition ${
                    active
                      ? "border-ink text-ink"
                      : "border-transparent text-muted hover:text-ink"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            <a
              href={explorerAccountUrl(PRECISION_POOLS_PROGRAM_ID)}
              target="_blank"
              rel="noreferrer"
              className="hidden items-center gap-1.5 rounded-full bg-tint px-3 py-1.5 text-xs font-medium text-ink/80 transition hover:bg-line/70 lg:inline-flex"
              title="View deployed program on Solana Devnet Explorer"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              Devnet
            </a>

            <button
              type="button"
              onClick={handleFaucetClick}
              className="rounded-full border border-[#D5D9E0] bg-canvas px-4 py-1.5 text-xs font-medium text-ink transition hover:border-ink/40 hover:bg-tint sm:text-[13px]"
            >
              Faucet
            </button>

            <div className="hidden sm:block">
              <WalletMultiButton />
            </div>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="rounded-full border border-line p-2 text-muted hover:bg-tint hover:text-ink sm:hidden"
              aria-label="Toggle wallet and network menu"
            >
              {mobileMenuOpen ? (
                <X className="h-4 w-4" />
              ) : (
                <Menu className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        {/* Always-visible compact navigation strip on mobile & small tablet viewports */}
        <nav
          className="flex items-center gap-6 border-t border-line/70 px-4 md:hidden"
          aria-label="Mobile navigation"
        >
          {NAV_ITEMS.map((item) => {
            const active = isNavActive(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileMenuOpen(false)}
                className={`border-b-2 py-2.5 text-xs font-medium transition ${
                  active
                    ? "border-ink text-ink"
                    : "border-transparent text-muted hover:text-ink"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        {mobileMenuOpen && (
          <div className="border-t border-line bg-canvas px-4 py-3 sm:hidden">
            <div className="flex items-center justify-between gap-3">
              <WalletMultiButton />
              <a
                href={explorerAccountUrl(PRECISION_POOLS_PROGRAM_ID)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs text-muted hover:text-ink"
              >
                Devnet program
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        )}
      </header>

      {faucetNoticeOpen && !publicKey && (
        <div
          role="status"
          aria-live="polite"
          className="fixed right-4 top-[112px] z-40 w-[calc(100vw-2rem)] max-w-sm rounded-2xl border border-amber-200 bg-canvas p-4 shadow-lg sm:right-6 md:top-[76px]"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div className="min-w-0 flex-1 text-xs">
              <p className="font-semibold text-ink">
                Connect a Solana Devnet wallet first
              </p>
              <p className="mt-1 leading-relaxed text-muted">
                Connect Phantom or Solflare on Solana Devnet to mint devnet demo
                USD. If your wallet has 0 SOL for gas, grab free Devnet SOL
                first.
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setFaucetNoticeOpen(false);
                    setWalletModalVisible(true);
                  }}
                  className="rounded-full bg-ink px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-ink/85"
                >
                  Connect wallet
                </button>
                <a
                  href={SOLANA_DEVNET_FAUCET_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-royal hover:underline"
                >
                  Get Devnet SOL
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setFaucetNoticeOpen(false)}
              className="rounded-lg p-1 text-muted hover:bg-tint hover:text-ink"
              aria-label="Dismiss wallet prompt"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      <FaucetModal open={faucetOpen} onClose={() => setFaucetOpen(false)} />
    </>
  );
}
