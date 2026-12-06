"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { ArrowRight, Check, CheckCircle2, Copy, Loader2 } from "lucide-react";
import { buildEmbedUrl } from "@sdk/builder.ts";
import type { PoolAccount } from "@sdk/client.ts";
import { FEATURED_POOL_ADDRESS } from "@/lib/config";
import {
  formatShortTimestamp,
  formatTestUsdc,
  formatUsdNumber,
  shortenAddress,
} from "@/lib/format";
import { fetchAllPools, getPoolKindLabel, getPoolPhase } from "@/lib/pools";

interface SerializedTrigger {
  symbol: string;
  subaccountIndex: number;
  takeProfitId: string;
  status: string;
  triggerPriceTicks: string;
  triggerPriceUsd: number;
  executionPriceTicks: string;
  side: string | null;
  source: "triggers" | "position";
}

interface PhoenixSuggestionResponse {
  symbol: string;
  marketPubkey: string;
  markPriceUsd: number;
  takeProfit: SerializedTrigger | null;
  takeProfits?: SerializedTrigger[];
  suggestedTargetUsd: number;
  suggestedTargetPrice: string;
  builderCode: string;
  reason: string;
  error?: string;
}

const SAMPLE_DEMO_WALLET = "8NmHXaYFsbWDyKvtgWNg62q3vvfp1hAd5EFU7HT1pFve";

export function BuildersShowcase() {
  const router = useRouter();
  const { connection } = useConnection();

  const [embedTab, setEmbedTab] = useState<"phoenix" | "research">("phoenix");
  const [sdkTab, setSdkTab] = useState<"tx" | "embed">("tx");
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [pools, setPools] = useState<PoolAccount[]>([]);
  const [selectedPoolAddress, setSelectedPoolAddress] = useState<string>(
    FEATURED_POOL_ADDRESS,
  );
  const [suggestion, setSuggestion] =
    useState<PhoenixSuggestionResponse | null>(null);
  const [loadingSuggestion, setLoadingSuggestion] = useState(true);
  const [traderInput, setTraderInput] = useState("");
  const [lastQueriedTrader, setLastQueriedTrader] = useState<string | null>(
    null,
  );
  const [samplePreviewActive, setSamplePreviewActive] = useState(false);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const [sizeSol, setSizeSol] = useState("10");
  const [leverage, setLeverage] = useState("5");
  const [takeProfitInput, setTakeProfitInput] = useState("");
  const [userEditedTp, setUserEditedTp] = useState(false);
  const [launchingPool, setLaunchingPool] = useState(false);

  const loadPools = useCallback(async () => {
    try {
      const list = await fetchAllPools(connection);
      setPools(list);
      const nowSecs = Math.floor(Date.now() / 1000);
      const openPools = list.filter((p) => getPoolPhase(p, nowSecs) === "open");
      const featured = openPools.find(
        (p) => p.address.toBase58() === FEATURED_POOL_ADDRESS,
      );
      if (featured) {
        setSelectedPoolAddress(featured.address.toBase58());
      } else if (openPools.length > 0) {
        setSelectedPoolAddress(openPools[0]!.address.toBase58());
      } else if (list.length > 0) {
        setSelectedPoolAddress(list[0]!.address.toBase58());
      }
    } catch {
      // keep default featured pool
    }
  }, [connection]);

  const fetchSuggestion = useCallback(
    async (trader?: string, forceUpdateTp = false) => {
      const url = trader
        ? `/api/phoenix?trader=${encodeURIComponent(trader)}`
        : "/api/phoenix";
      const res = await fetch(url);
      const data = (await res.json()) as PhoenixSuggestionResponse;
      if (!res.ok) {
        throw new Error(data.error || "Could not read Phoenix API.");
      }
      setSuggestion(data);
      if (forceUpdateTp || !userEditedTp) {
        if (data.takeProfit) {
          setTakeProfitInput(data.takeProfit.triggerPriceUsd.toFixed(2));
        } else {
          setTakeProfitInput((data.markPriceUsd * 1.05).toFixed(2));
        }
      }
      return data;
    },
    [userEditedTp],
  );

  useEffect(() => {
    loadPools();
    setLoadingSuggestion(true);
    fetchSuggestion()
      .catch((err) => {
        setLookupError(
          err instanceof Error ? err.message : "Could not reach Phoenix API.",
        );
      })
      .finally(() => setLoadingSuggestion(false));
  }, [loadPools, fetchSuggestion]);

  async function handleReadTrader(e: React.FormEvent) {
    e.preventDefault();
    setLookupError(null);
    setLookupBusy(true);
    setSamplePreviewActive(false);
    try {
      const trimmed = traderInput.trim();
      setLastQueriedTrader(trimmed || null);
      await fetchSuggestion(trimmed || undefined, true);
      setUserEditedTp(false);
    } catch (err) {
      setLookupError(
        err instanceof Error
          ? err.message
          : "Could not read take-profit for this wallet.",
      );
    } finally {
      setLookupBusy(false);
    }
  }

  function handleLoadSampleActiveTp() {
    const baseMark = suggestion?.markPriceUsd ?? 67.1;
    const sampleTarget = Number((baseMark * 1.075).toFixed(2));
    setLookupError(null);
    setTraderInput(SAMPLE_DEMO_WALLET);
    setLastQueriedTrader(SAMPLE_DEMO_WALLET);
    setSamplePreviewActive(true);
    setTakeProfitInput(sampleTarget.toFixed(2));
    setUserEditedTp(false);
    setEmbedTab("phoenix");
    setSuggestion({
      symbol: suggestion?.symbol ?? "SOL",
      marketPubkey: suggestion?.marketPubkey ?? "SOL-PERP",
      markPriceUsd: baseMark,
      takeProfit: {
        symbol: "SOL",
        subaccountIndex: 0,
        takeProfitId: "sample-tp-409",
        status: "Sample preview",
        triggerPriceTicks: String(Math.round(sampleTarget * 100)),
        triggerPriceUsd: sampleTarget,
        executionPriceTicks: String(Math.round(sampleTarget * 100)),
        side: "Sell",
        source: "triggers",
      },
      takeProfits: [
        {
          symbol: "SOL",
          subaccountIndex: 0,
          takeProfitId: "sample-tp-409",
          status: "Sample preview",
          triggerPriceTicks: String(Math.round(sampleTarget * 100)),
          triggerPriceUsd: sampleTarget,
          executionPriceTicks: String(Math.round(sampleTarget * 100)),
          side: "Sell",
          source: "triggers",
        },
      ],
      suggestedTargetUsd: sampleTarget,
      suggestedTargetPrice: String(Math.round(sampleTarget * 1e8)),
      builderCode: "PHOENIX_PLUGIN",
      reason:
        "Sample active SOL-PERP take-profit loaded for demo preview. Click Add to Friday's precision pool to test the prefilled entry.",
    });
  }

  async function handleResetToLiveLookup() {
    setSamplePreviewActive(false);
    setTraderInput("");
    setLastQueriedTrader(null);
    setLookupError(null);
    setLookupBusy(true);
    try {
      await fetchSuggestion(undefined, true);
      setUserEditedTp(false);
    } catch (err) {
      setLookupError(
        err instanceof Error ? err.message : "Could not reach Phoenix API.",
      );
    } finally {
      setLookupBusy(false);
    }
  }

  async function handleAddToPool() {
    setLaunchingPool(true);
    setLookupError(null);
    const parsedTp = Number(takeProfitInput);

    if (samplePreviewActive && Number.isFinite(parsedTp) && parsedTp > 0) {
      router.push(
        buildEmbedUrl({
          baseUrl: "",
          pool: selectedPoolAddress,
          targetUsd: parsedTp,
          builderCode: "PHOENIX_PLUGIN",
          source: "phoenix",
        }),
      );
      return;
    }

    try {
      const fresh = await fetchSuggestion(
        traderInput.trim() || undefined,
        false,
      );
      const chosenTarget =
        fresh.takeProfit && !userEditedTp
          ? fresh.suggestedTargetUsd
          : Number.isFinite(parsedTp) && parsedTp > 0
            ? parsedTp
            : fresh.suggestedTargetUsd;

      router.push(
        buildEmbedUrl({
          baseUrl: "",
          pool: selectedPoolAddress,
          targetUsd: chosenTarget,
          builderCode: fresh.builderCode,
          source: "phoenix",
        }),
      );
    } catch (err) {
      if (Number.isFinite(parsedTp) && parsedTp > 0) {
        router.push(
          buildEmbedUrl({
            baseUrl: "",
            pool: selectedPoolAddress,
            targetUsd: parsedTp,
            builderCode: "PHOENIX_PLUGIN",
            source: "phoenix",
          }),
        );
        return;
      }
      setLookupError(
        err instanceof Error
          ? err.message
          : "Could not prepare pool entry suggestion.",
      );
      setLaunchingPool(false);
    }
  }

  function handleResearchEmbedEnter(targetUsd: number) {
    router.push(
      buildEmbedUrl({
        baseUrl: "",
        pool: selectedPoolAddress,
        targetUsd,
        stakeUsdc: 25,
        builderCode: "RESEARCH_FEED",
      }),
    );
  }

  const markUsd = suggestion?.markPriceUsd ?? null;
  const mockEstimatedProfit = useMemo(() => {
    const size = Number(sizeSol);
    const tp = Number(takeProfitInput);
    if (
      !markUsd ||
      !Number.isFinite(size) ||
      size <= 0 ||
      !Number.isFinite(tp) ||
      tp <= 0
    ) {
      return null;
    }
    return (tp - markUsd) * size;
  }, [sizeSol, takeProfitInput, markUsd]);

  const openPools = useMemo(() => {
    const nowSecs = Math.floor(Date.now() / 1000);
    return pools.filter((p) => getPoolPhase(p, nowSecs) === "open");
  }, [pools]);

  const researchTarget = markUsd ? Number((markUsd * 1.08).toFixed(2)) : 74.0;
  const displayTarget =
    Number.isFinite(Number(takeProfitInput)) && Number(takeProfitInput) > 0
      ? Number(takeProfitInput).toFixed(2)
      : researchTarget.toFixed(2);

  const txSnippet = `import { Connection, Transaction } from "@solana/web3.js";
import { prepareBuilderEntry, suggestPoolEntry } from "@vernier/sdk";

const suggestion = await suggestPoolEntry(traderWallet, undefined, "PHOENIX_PLUGIN");
const { instruction, simulation } = await prepareBuilderEntry({
  connection: new Connection("https://api.devnet.solana.com"),
  pool: "${selectedPoolAddress}",
  userWallet: traderWallet,
  targetUsd: suggestion.suggestedTargetUsd, // ${displayTarget}
  stakeUsdc: 25,
  builderCode: suggestion.builderCode,
});
// Ready-to-sign tx + local payout simulation (multiplier, exact zone)
const tx = new Transaction().add(instruction);`;

  const embedSnippet = `import { buildEmbedUrl } from "@vernier/sdk";

const url = buildEmbedUrl({
  baseUrl: "https://vernier-solana.vercel.app",
  pool: "${selectedPoolAddress}",
  targetUsd: ${displayTarget},
  stakeUsdc: 25,
  builderCode: "RESEARCH_FEED",
});
// -> ${buildEmbedUrl({
    pool: selectedPoolAddress,
    targetUsd: displayTarget,
    stakeUsdc: 25,
    builderCode: "RESEARCH_FEED",
  })}`;

  const activeSnippet = sdkTab === "tx" ? txSnippet : embedSnippet;

  async function handleCopySnippet() {
    try {
      await navigator.clipboard.writeText(activeSnippet);
      setCopiedSnippet(true);
      setTimeout(() => setCopiedSnippet(false), 2000);
    } catch {
      // Clipboard API may be unavailable in non-secure contexts
    }
  }

  return (
    <div className="space-y-8">
      {/* Header & 3-step pills */}
      <div className="flex flex-col gap-5 border-b border-line pb-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <h1 className="font-serif text-4xl font-normal tracking-tight text-ink">
            Builder &amp; Venue SDK
          </h1>
          <p className="mt-2 text-[15px] leading-relaxed text-muted">
            Embed shared precision pools inside perp order tickets, wallets, or
            research posts. Earn automated fee share via{" "}
            <code className="rounded bg-tint px-1.5 py-0.5 font-mono text-xs text-ink">
              builder_code
            </code>
            .
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <span className="rounded-full border border-line bg-tint px-3.5 py-1.5 text-xs font-medium text-ink/80">
            <strong className="mr-1 text-accent">1</strong> Read pool signal
          </span>
          <span className="rounded-full border border-line bg-tint px-3.5 py-1.5 text-xs font-medium text-ink/80">
            <strong className="mr-1 text-accent">2</strong> One-click entry
          </span>
          <span className="rounded-full border border-line bg-tint px-3.5 py-1.5 text-xs font-medium text-ink/80">
            <strong className="mr-1 text-accent">3</strong> On-chain builder_code
          </span>
        </div>
      </div>

      {/* Main 2-column showcase */}
      <div className="grid gap-7 lg:grid-cols-12 lg:items-start">
        {/* Left: Dark interactive embed preview with Phoenix Perps / Research embed tabs */}
        <div className="min-w-0 space-y-3 lg:col-span-7">
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex rounded-full border border-line bg-[#F3F4F6] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setEmbedTab("phoenix")}
                className={`rounded-full px-3.5 py-1.5 font-medium transition ${
                  embedTab === "phoenix"
                    ? "bg-canvas text-ink shadow-sm"
                    : "text-muted hover:text-ink"
                }`}
              >
                Phoenix Perps
              </button>
              <button
                type="button"
                onClick={() => setEmbedTab("research")}
                className={`rounded-full px-3.5 py-1.5 font-medium transition ${
                  embedTab === "research"
                    ? "bg-canvas text-ink shadow-sm"
                    : "text-muted hover:text-ink"
                }`}
              >
                Research embed
              </button>
            </div>
            <span className="font-mono text-[11px] text-muted">
              0% fee in V1 (fee_bps ready for V2)
            </span>
          </div>

          {embedTab === "phoenix" ? (
            <section className="rounded-[22px] border border-[#1F242D] bg-ink p-6 text-white sm:p-8">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#1E242E] pb-5">
                <div>
                  <p className="text-xs text-[#8B95A5]">Phoenix Perps</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
                    <span className="rounded-md bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-bold tracking-wider text-emerald-400">
                      LONG
                    </span>
                    <span className="text-lg font-semibold text-white">
                      SOL-PERP
                    </span>
                    <span className="font-mono text-sm text-[#9CA3AF]">
                      Mark{" "}
                      {loadingSuggestion || markUsd === null
                        ? "..."
                        : formatUsdNumber(markUsd)}
                    </span>
                  </div>
                </div>
                <span className="rounded-full border border-amber-500/35 bg-amber-500/10 px-3 py-1 text-xs font-medium text-amber-300">
                  Mock integration &middot; Read-only
                </span>
              </div>

              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="mock-size"
                    className="text-xs text-[#8B95A5]"
                  >
                    Position size
                  </label>
                  <div className="relative mt-2">
                    <input
                      id="mock-size"
                      type="text"
                      inputMode="decimal"
                      value={sizeSol}
                      onChange={(e) => setSizeSol(e.target.value)}
                      className="w-full rounded-xl border border-[#242C38] bg-[#12161D] py-3 pl-4 pr-14 font-mono text-sm font-semibold text-white focus:border-emerald-400 focus:outline-none"
                    />
                    <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 font-mono text-xs text-[#6B7280]">
                      SOL
                    </span>
                  </div>
                </div>

                <div>
                  <p className="text-xs text-[#8B95A5]">Leverage</p>
                  <div className="mt-2 grid grid-cols-4 gap-2 font-mono text-xs">
                    {["2", "5", "10", "20"].map((lev) => (
                      <button
                        key={lev}
                        type="button"
                        onClick={() => setLeverage(lev)}
                        className={`rounded-xl border py-3 font-medium transition ${
                          leverage === lev
                            ? "border-[#4B5563] bg-[#1E2734] text-white"
                            : "border-[#242C38] bg-[#12161D] text-[#8B95A5] hover:text-white"
                        }`}
                      >
                        {lev}x
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="mt-4">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="mock-tp" className="text-[#8B95A5]">
                    Take-profit price
                  </label>
                  {mockEstimatedProfit !== null && (
                    <span className="font-mono text-emerald-400">
                      {mockEstimatedProfit >= 0 ? "+" : ""}
                      {formatUsdNumber(mockEstimatedProfit)} est. PnL
                    </span>
                  )}
                </div>
                <div className="relative mt-2">
                  <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 font-mono text-sm text-[#6B7280]">
                    $
                  </span>
                  <input
                    id="mock-tp"
                    type="text"
                    inputMode="decimal"
                    value={takeProfitInput}
                    onChange={(e) => {
                      setTakeProfitInput(e.target.value);
                      setUserEditedTp(true);
                    }}
                    placeholder="72.50"
                    className="w-full rounded-xl border border-[#242C38] bg-[#12161D] py-3 pl-8 pr-4 font-mono text-[15px] font-semibold text-white focus:border-emerald-400 focus:outline-none"
                  />
                </div>
              </div>

              {openPools.length > 0 && (
                <div className="mt-4">
                  <label
                    htmlFor="pool-select"
                    className="text-[11px] text-[#8B95A5]"
                  >
                    Destination devnet pool
                  </label>
                  <select
                    id="pool-select"
                    value={selectedPoolAddress}
                    onChange={(e) => setSelectedPoolAddress(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-[#242C38] bg-[#12161D] px-3 py-2.5 text-xs text-[#D1D5DB] focus:border-emerald-400 focus:outline-none"
                  >
                    {openPools.map((p) => (
                      <option
                        key={p.address.toBase58()}
                        value={p.address.toBase58()}
                      >
                        {getPoolKindLabel(p)} ({shortenAddress(p.address.toBase58(), 5)})
                        {" · "}Expires {formatShortTimestamp(p.settleTs)}
                        {" · "}Pot {formatTestUsdc(p.totalStake)} test USDC
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Embedded Vernier Plug-in Bar */}
              <div className="mt-6 flex flex-col gap-4 rounded-2xl border border-emerald-400/30 bg-emerald-500/10 p-5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-semibold text-white">
                    Add ${takeProfitInput || "72.50"} to Friday&apos;s precision
                    pool
                  </p>
                  <span className="mt-1.5 inline-block rounded-md bg-emerald-400/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300">
                    PHOENIX_PLUGIN
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleAddToPool}
                  disabled={launchingPool || loadingSuggestion}
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full bg-white px-5 py-2.5 text-xs font-semibold text-ink transition hover:bg-white/90 disabled:opacity-50"
                >
                  {launchingPool ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Preparing...
                    </>
                  ) : (
                    <>
                      Add to Friday&apos;s precision pool
                      <ArrowRight className="h-3.5 w-3.5" />
                    </>
                  )}
                </button>
              </div>
            </section>
          ) : (
            /* Compact Crypto Research Article Embed Preview */
            <section className="rounded-[22px] border border-line bg-tint/50 p-6 sm:p-8">
              <div className="flex items-center justify-between text-xs text-muted">
                <span className="font-mono uppercase tracking-wider">
                  Sample research article embed
                </span>
                <span className="rounded-full bg-canvas px-2.5 py-0.5 font-mono text-[11px] text-ink border border-line">
                  RESEARCH_FEED
                </span>
              </div>

              <article className="mt-4 space-y-3">
                <h2 className="font-serif text-2xl font-normal text-ink">
                  SOL Weekly Desk Note: Liquidity Sweep Into Expiry
                </h2>
                <p className="text-sm leading-relaxed text-muted">
                  Funding has reset near neutral while spot bids sit stacked
                  below current levels. Our base case puts Friday&apos;s Pyth
                  settlement print near{" "}
                  <strong className="font-mono text-ink">
                    {formatUsdNumber(researchTarget)}
                  </strong>
                  .
                </p>

                {/* Embedded compact Vernier widget inside the article */}
                <div className="mt-4 rounded-2xl border border-line bg-canvas p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-ink">
                      SOL / USD &middot; Weekly Precision Pool
                    </span>
                    <span className="font-mono text-accent">
                      Closer earns more
                    </span>
                  </div>
                  <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="font-mono text-[10px] uppercase tracking-wider text-muted">
                        Author call
                      </p>
                      <p className="font-serif text-3xl font-normal text-ink">
                        {formatUsdNumber(researchTarget)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleResearchEmbedEnter(researchTarget)}
                      className="inline-flex items-center justify-center gap-2 rounded-full bg-ink px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-ink/85"
                    >
                      Back or fade this call
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </article>
            </section>
          )}
        </div>

        {/* Right: Crisp White Read-Only Phoenix Wallet Lookup */}
        <section className="min-w-0 rounded-[22px] border border-line bg-canvas p-6 sm:p-7 lg:col-span-5">
          <h2 className="font-serif text-2xl font-normal text-ink">
            Read a live Phoenix wallet
          </h2>
          <p className="mt-2 text-xs leading-relaxed text-muted">
            Read-only lookup via{" "}
            <code className="font-mono text-ink">suggestPoolEntry</code>.
            Nothing is signed or sent on Phoenix mainnet.
          </p>

          <form onSubmit={handleReadTrader} className="mt-5 space-y-3">
            <input
              id="phoenix-wallet"
              type="text"
              value={traderInput}
              onChange={(e) => setTraderInput(e.target.value)}
              placeholder="Paste Solana wallet address..."
              className="w-full rounded-xl border border-[#D5D9E0] bg-canvas px-4 py-2.5 font-mono text-xs text-ink placeholder:text-muted/70 focus:border-ink focus:outline-none"
            />
            <button
              type="submit"
              disabled={lookupBusy}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-ink py-2.5 text-xs font-semibold text-white transition hover:bg-ink/85 disabled:opacity-50"
            >
              {lookupBusy ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Reading Phoenix state...
                </>
              ) : (
                "Read take-profit"
              )}
            </button>
          </form>

          {lookupError && (
            <div className="mt-4 rounded-xl border border-amber-200 bg-warm-light p-3 text-xs text-amber-950">
              {lookupError}
            </div>
          )}

          {suggestion && (
            <div className="mt-5 rounded-2xl border border-line bg-tint p-5 text-[13px]">
              <div className="flex items-center justify-between border-b border-line pb-2.5">
                <span className="text-muted">Market</span>
                <span className="font-mono font-semibold text-ink">
                  {suggestion.symbol}
                </span>
              </div>
              <div className="flex items-center justify-between border-b border-line py-2.5">
                <span className="text-muted">Live mark</span>
                <span className="font-mono font-semibold text-ink">
                  {formatUsdNumber(suggestion.markPriceUsd)}
                </span>
              </div>
              <div className="flex items-center justify-between border-b border-line py-2.5">
                <span className="text-muted">Suggested target</span>
                <span className="font-mono font-semibold text-accent">
                  {formatUsdNumber(suggestion.suggestedTargetUsd)}
                </span>
              </div>
              <div className="flex items-center justify-between pt-2.5">
                <span className="text-muted">Builder code</span>
                <span className="font-mono font-semibold text-ink">
                  {suggestion.builderCode}
                </span>
              </div>

              {suggestion.takeProfit ? (
                <div className="mt-4 rounded-xl border border-emerald-200 bg-accent-light p-3.5 text-xs text-emerald-950">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-accent" />
                      {samplePreviewActive
                        ? "Sample active take-profit loaded"
                        : "Active Phoenix take-profit found"}
                    </div>
                    {samplePreviewActive && (
                      <button
                        type="button"
                        onClick={handleResetToLiveLookup}
                        className="shrink-0 font-medium text-emerald-900 underline hover:text-ink"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                  <p className="mt-1 font-mono text-[11px] text-emerald-900">
                    Trigger #{suggestion.takeProfit.takeProfitId || "active"} at{" "}
                    {formatUsdNumber(suggestion.takeProfit.triggerPriceUsd)} (
                    {suggestion.takeProfit.status})
                    {suggestion.takeProfits && suggestion.takeProfits.length > 1
                      ? ` · +${suggestion.takeProfits.length - 1} more active`
                      : ""}
                  </p>
                  {samplePreviewActive && (
                    <p className="mt-1.5 text-[11px] leading-relaxed text-emerald-900/90">
                      Order ticket prefilled on the left. Click{" "}
                      <strong>Add to Friday&apos;s precision pool</strong> to
                      carry this target into the pool.
                    </p>
                  )}
                </div>
              ) : (
                <div className="mt-4 rounded-xl border border-dashed border-[#D5D9E0] bg-canvas p-3.5 text-xs">
                  <p className="font-semibold text-ink">
                    {lastQueriedTrader
                      ? "No active SOL-PERP take-profit found"
                      : "No wallet take-profit loaded"}
                  </p>
                  <p className="mt-1 leading-relaxed text-muted">
                    {lastQueriedTrader
                      ? `Wallet ${shortenAddress(lastQueriedTrader, 5)} has no open Phoenix SOL take-profit trigger right now. Vernier falls back to the live mark.`
                      : "Paste any Solana wallet with an open Phoenix SOL-PERP trigger, or preview the flow with a sample active wallet."}
                  </p>
                  <button
                    type="button"
                    onClick={handleLoadSampleActiveTp}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-[#D5D9E0] bg-tint px-3.5 py-1.5 text-xs font-medium text-ink transition hover:border-ink/40 hover:bg-canvas"
                  >
                    Load sample active TP
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Plug-and-Play Builder SDK Quickstart Card */}
      <section className="min-w-0 rounded-[22px] border border-line bg-canvas p-6 sm:p-7">
        <div className="flex flex-col gap-3 border-b border-line pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-serif text-2xl font-normal text-ink">
              Plug-and-play Builder SDK
            </h2>
            <p className="mt-1 text-xs text-muted">
              Derives pool vault PDAs, user USDC ATAs, and runs local payout
              simulation in one call via{" "}
              <code className="font-mono text-ink">sdk/builder.ts</code>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-full border border-line bg-[#F3F4F6] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setSdkTab("tx")}
                className={`rounded-full px-3 py-1 font-medium transition ${
                  sdkTab === "tx"
                    ? "bg-canvas text-ink shadow-sm"
                    : "text-muted hover:text-ink"
                }`}
              >
                prepareBuilderEntry
              </button>
              <button
                type="button"
                onClick={() => setSdkTab("embed")}
                className={`rounded-full px-3 py-1 font-medium transition ${
                  sdkTab === "embed"
                    ? "bg-canvas text-ink shadow-sm"
                    : "text-muted hover:text-ink"
                }`}
              >
                buildEmbedUrl
              </button>
            </div>
            <button
              type="button"
              onClick={handleCopySnippet}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#D5D9E0] bg-canvas px-3.5 py-1.5 text-xs font-medium text-ink transition hover:border-ink/40 hover:bg-tint"
            >
              {copiedSnippet ? (
                <>
                  <Check className="h-3.5 w-3.5 text-accent" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-muted" />
                  Copy snippet
                </>
              )}
            </button>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto rounded-2xl border border-[#1F242D] bg-ink p-4 sm:p-5">
          <pre className="font-mono text-xs leading-relaxed text-[#E5E7EB]">
            <code>{activeSnippet}</code>
          </pre>
        </div>
      </section>
    </div>
  );
}
