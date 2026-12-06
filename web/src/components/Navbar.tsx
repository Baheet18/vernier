"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { ExternalLink, Menu, X } from "lucide-react";
import { PRECISION_POOLS_PROGRAM_ID, explorerAccountUrl } from "@/lib/config";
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
  const [faucetOpen, setFaucetOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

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
              onClick={() => setFaucetOpen(true)}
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

      <FaucetModal open={faucetOpen} onClose={() => setFaucetOpen(false)} />
    </>
  );
}
