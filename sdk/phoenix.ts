/**
 * Read-only Phoenix mainnet adapter.
 *
 * Checked against the live API on 3 Dec 2026:
 * - `GET /v1/view/exchange/markets` lists the SOL perp as symbol `SOL`, not `SOL-PERP`.
 *   `SOL-PERP` returns 404. The markets payload is configuration. It does not include a mark.
 * - `GET /v1/market/SOL/mark-price` returns `{ symbol, slot, slotIndex, markPrice: { price, slot } | null }`.
 * - `GET /v1/trader/state/{authority}` returns `{ authority, traderPdaIndex, slot, slotIndex, snapshot }`.
 *   Take-profits live on `snapshot.subaccounts[].triggers[]` (canonical) and, on older
 *   payloads, on `snapshot.subaccounts[].positions[].takeProfitTriggers`.
 *   An empty trader omits `triggers` and `positions`.
 * - USD from ticks: `ticks * tickSize * 10^baseLotsDecimals / 1_000_000` for SOL
 *   (`tickSize` 100, `baseLotsDecimals` 2), so one tick is one cent.
 */

const PHOENIX_API = "https://perp-api.phoenix.trade";
const QUOTE_LOTS_PER_USD = 1_000_000n;
const TERMINAL = new Set(["cancelled", "canceled", "filled", "executed", "triggered", "complete", "completed", "expired"]);

export interface PhoenixMarket {
  symbol: string;
  marketPubkey: string;
  tickSize: bigint;
  baseLotsDecimals: number;
  name: string | null;
}

export interface PhoenixMark {
  symbol: string;
  priceUsd: number;
  slot: number;
}

export interface TakeProfitTrigger {
  symbol: string;
  subaccountIndex: number;
  takeProfitId: string;
  status: string;
  triggerPriceTicks: bigint;
  triggerPriceUsd: number;
  executionPriceTicks: bigint;
  side: string | null;
  source: "triggers" | "position";
}

export interface PoolEntrySuggestion {
  symbol: string;
  marketPubkey: string;
  markPriceUsd: number;
  takeProfit: TakeProfitTrigger | null;
  takeProfits: TakeProfitTrigger[];
  suggestedTargetPrice: bigint;
  suggestedTargetUsd: number;
  builderCode: string;
  reason: string;
}

export function ticksToUsd(ticks: bigint, tickSize: bigint, baseLotsDecimals: number): number {
  const scale = 10n ** BigInt(Math.abs(baseLotsDecimals));
  if (baseLotsDecimals >= 0) {
    return Number((ticks * tickSize * scale * 1_000_000n) / QUOTE_LOTS_PER_USD) / 1_000_000;
  }
  return Number((ticks * tickSize * 1_000_000n) / (scale * QUOTE_LOTS_PER_USD)) / 1_000_000;
}

export function usdToPrice1e8FromNumber(usd: number): bigint {
  return BigInt(Math.round(usd * 1e8));
}

export function resolveSolMarket(markets: unknown[]): PhoenixMarket {
  const rows = markets.map(asMarket).filter((row): row is PhoenixMarket => row !== null);
  const exact = rows.find((row) => row.symbol === "SOL" || row.symbol === "SOL-PERP");
  if (!exact) throw new Error("Phoenix markets response has no SOL perp");
  return exact;
}

export function parseMarkPrice(body: unknown): PhoenixMark {
  const record = asRecord(body);
  const mark = asRecord(record.markPrice);
  const price = mark.price;
  if (typeof price !== "number" || !Number.isFinite(price)) {
    throw new Error("Phoenix mark price was missing");
  }
  return {
    symbol: String(record.symbol ?? ""),
    priceUsd: price,
    slot: Number(record.slot ?? 0),
  };
}

export function parseTakeProfits(state: unknown, market: PhoenixMarket): TakeProfitTrigger[] {
  const snapshot = asRecord(asRecord(state).snapshot);
  const subaccounts = Array.isArray(snapshot.subaccounts) ? snapshot.subaccounts : [];
  const found: TakeProfitTrigger[] = [];
  for (const sub of subaccounts) {
    const row = asRecord(sub);
    const subaccountIndex = Number(row.subaccountIndex ?? 0);
    for (const group of arrayOf(row.triggers)) {
      const symbol = String(asRecord(group).symbol ?? "");
      if (!symbolMatches(symbol, market.symbol)) continue;
      for (const trigger of arrayOf(asRecord(group).takeProfitTriggers)) {
        const parsed = parseTrigger(trigger, symbol, subaccountIndex, market, "triggers");
        if (parsed) found.push(parsed);
      }
    }
    for (const position of arrayOf(row.positions)) {
      const symbol = String(asRecord(position).symbol ?? market.symbol);
      if (!symbolMatches(symbol, market.symbol)) continue;
      for (const trigger of arrayOf(asRecord(position).takeProfitTriggers)) {
        const parsed = parseTrigger(trigger, symbol, subaccountIndex, market, "position");
        if (parsed) found.push(parsed);
      }
    }
  }
  return found.filter((trigger) => !TERMINAL.has(trigger.status.toLowerCase()));
}

export async function suggestPoolEntry(
  trader?: string,
  baseUrl = PHOENIX_API,
  builderCode = "PHOENIX_PLUGIN",
): Promise<PoolEntrySuggestion> {
  const markets = await getJson(`${baseUrl}/v1/view/exchange/markets`);
  if (!Array.isArray(markets)) throw new Error("Phoenix markets response was not a list");
  const market = resolveSolMarket(markets);
  const mark = parseMarkPrice(await getJson(`${baseUrl}/v1/market/${encodeURIComponent(market.symbol)}/mark-price`));
  let takeProfits: TakeProfitTrigger[] = [];
  if (trader) {
    const state = await getJson(`${baseUrl}/v1/trader/state/${trader}`);
    takeProfits = parseTakeProfits(state, market);
  }
  const takeProfit = takeProfits[0] ?? null;
  const suggestedTargetUsd = takeProfit?.triggerPriceUsd ?? mark.priceUsd;
  const resolvedBuilderCode = builderCode.trim().slice(0, 16) || "PHOENIX_PLUGIN";
  return {
    symbol: market.symbol,
    marketPubkey: market.marketPubkey,
    markPriceUsd: mark.priceUsd,
    takeProfit,
    takeProfits,
    suggestedTargetUsd,
    suggestedTargetPrice: usdToPrice1e8FromNumber(suggestedTargetUsd),
    builderCode: resolvedBuilderCode,
    reason: takeProfit
      ? `Active ${market.symbol} take-profit ${takeProfit.takeProfitId} at ${takeProfit.triggerPriceUsd} USD`
      : `No active ${market.symbol} take-profit. Suggested target is the mark, ${mark.priceUsd} USD`,
  };
}

async function getJson(url: string): Promise<unknown> {
  const response = await fetch(url, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`Phoenix ${response.status} for ${url}`);
  return response.json();
}

function parseTrigger(
  value: unknown,
  symbol: string,
  subaccountIndex: number,
  market: PhoenixMarket,
  source: "triggers" | "position",
): TakeProfitTrigger | null {
  const row = asRecord(value);
  const trigger = asRecord(row.trigger);
  const ticks = trigger.triggerPriceTicks;
  if (typeof ticks !== "string" && typeof ticks !== "number") return null;
  const triggerPriceTicks = BigInt(ticks);
  const execution = trigger.executionPriceTicks;
  return {
    symbol,
    subaccountIndex,
    takeProfitId: String(row.takeProfitId ?? ""),
    status: String(row.status ?? ""),
    triggerPriceTicks,
    triggerPriceUsd: ticksToUsd(triggerPriceTicks, market.tickSize, market.baseLotsDecimals),
    executionPriceTicks: typeof execution === "string" || typeof execution === "number" ? BigInt(execution) : 0n,
    side: typeof trigger.side === "string" ? trigger.side : null,
    source,
  };
}

function asMarket(value: unknown): PhoenixMarket | null {
  const row = asRecord(value);
  if (typeof row.symbol !== "string" || typeof row.marketPubkey !== "string") return null;
  return {
    symbol: row.symbol,
    marketPubkey: row.marketPubkey,
    tickSize: BigInt(row.tickSize as string | number),
    baseLotsDecimals: Number(row.baseLotsDecimals),
    name: typeof asRecord(row.metadata).name === "string" ? String(asRecord(row.metadata).name) : null,
  };
}

function symbolMatches(symbol: string, marketSymbol: string): boolean {
  if (symbol === marketSymbol) return true;
  const aliases = new Set([marketSymbol, "SOL", "SOL-PERP"]);
  return aliases.has(symbol) && aliases.has(marketSymbol);
}

function arrayOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}
