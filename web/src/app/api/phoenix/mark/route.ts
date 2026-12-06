import { NextResponse } from "next/server";
import { parseMarkPrice, resolveSolMarket } from "@sdk/phoenix.ts";

const PHOENIX_API = "https://perp-api.phoenix.trade";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const marketsRes = await fetch(`${PHOENIX_API}/v1/view/exchange/markets`, {
      headers: { accept: "application/json" },
      next: { revalidate: 60 },
    });
    if (!marketsRes.ok) {
      return NextResponse.json(
        { error: `Phoenix markets returned HTTP ${marketsRes.status}` },
        { status: 502 },
      );
    }
    const markets = (await marketsRes.json()) as unknown[];
    const solMarket = resolveSolMarket(markets);

    const markRes = await fetch(
      `${PHOENIX_API}/v1/market/${encodeURIComponent(solMarket.symbol)}/mark-price`,
      {
        headers: { accept: "application/json" },
        cache: "no-store",
      },
    );
    if (!markRes.ok) {
      return NextResponse.json(
        { error: `Phoenix mark price returned HTTP ${markRes.status}` },
        { status: 502 },
      );
    }
    const mark = parseMarkPrice(await markRes.json());

    return NextResponse.json({
      symbol: mark.symbol || solMarket.symbol,
      marketPubkey: solMarket.marketPubkey,
      priceUsd: mark.priceUsd,
      slot: mark.slot,
      source: "Phoenix mainnet (read-only)",
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not fetch SOL mark price from Phoenix.",
      },
      { status: 502 },
    );
  }
}
