import type { Metadata } from "next";
import { Inter, JetBrains_Mono, Newsreader } from "next/font/google";
import type { ReactNode } from "react";
import { Navbar } from "@/components/Navbar";
import { WalletProvider } from "@/components/WalletProvider";
import {
  PRECISION_POOLS_PROGRAM_ID,
  SOLANA_DEVNET_FAUCET_URL,
  explorerAccountUrl,
} from "@/lib/config";
import "./globals.css";

const serif = Newsreader({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-serif",
  display: "swap",
});

const sans = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const mono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://vernier-solana.vercel.app"),
  title: "Vernier | Exact Price Markets on Solana",
  description:
    "Predict the exact closing price at expiry. Closer calls take a bigger share of the pool. Closer earns more.",
  openGraph: {
    title: "Vernier | Exact Price Markets on Solana",
    description:
      "Stake on the exact closing price of crypto's most liquid assets. Closer earns more.",
    url: "https://vernier-solana.vercel.app",
    siteName: "Vernier",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Vernier | Exact Price Markets on Solana",
    description:
      "Stake on the exact closing price of crypto's most liquid assets. Closer earns more.",
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en-GB"
      className={`${serif.variable} ${sans.variable} ${mono.variable}`}
    >
      <body className="flex min-h-screen flex-col bg-canvas font-sans text-ink">
        <WalletProvider>
          <Navbar />
          <main className="mx-auto w-full max-w-[1180px] flex-1 px-4 py-8 sm:px-6">
            {children}
          </main>
          <footer className="border-t border-line bg-canvas">
            <div className="mx-auto flex max-w-[1180px] flex-col gap-3 px-4 py-7 text-xs text-muted sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <div>
                <p className="font-medium text-ink">
                  Vernier (Solana Devnet only) &middot; All pools use devnet
                  demo USD
                </p>
                <p className="mt-0.5">
                  Closer earns more &middot; Settled deterministically via Pyth
                  Network price feeds at expiry.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-5">
                <a
                  href={explorerAccountUrl(PRECISION_POOLS_PROGRAM_ID)}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-ink hover:underline"
                >
                  Program {PRECISION_POOLS_PROGRAM_ID.toBase58().slice(0, 6)}...
                </a>
                <a
                  href={SOLANA_DEVNET_FAUCET_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-ink hover:underline"
                >
                  Devnet SOL Faucet
                </a>
              </div>
            </div>
          </footer>
        </WalletProvider>
      </body>
    </html>
  );
}
