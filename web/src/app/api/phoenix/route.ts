import { NextRequest, NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { suggestPoolEntry, type TakeProfitTrigger } from "@sdk/phoenix.ts";

export const dynamic = "force-dynamic";

function serializeTrigger(tp: TakeProfitTrigger) {
  return {
    symbol: tp.symbol,
    subaccountIndex: tp.subaccountIndex,
    takeProfitId: tp.takeProfitId,
    status: tp.status,
    triggerPriceTicks: tp.triggerPriceTicks.toString(),
    triggerPriceUsd: tp.triggerPriceUsd,
    executionPriceTicks: tp.executionPriceTicks.toString(),
    side: tp.side,
    source: tp.source,
  };
}

export async function GET(request: NextRequest) {
  const traderParam = request.nextUrl.searchParams.get("trader")?.trim() || "";
  const builderCodeParam =
    request.nextUrl.searchParams.get("builderCode")?.trim() || undefined;

  let validatedTrader: string | undefined;
  if (traderParam.length > 0) {
    try {
      validatedTrader = new PublicKey(traderParam).toBase58();
    } catch {
      return NextResponse.json(
        { error: "Enter a valid Solana wallet address." },
        { status: 400 },
      );
    }
  }

  try {
    const suggestion = await suggestPoolEntry(
      validatedTrader,
      undefined,
      builderCodeParam,
    );
    return NextResponse.json({
      symbol: suggestion.symbol,
      marketPubkey: suggestion.marketPubkey,
      markPriceUsd: suggestion.markPriceUsd,
      takeProfit: suggestion.takeProfit
        ? serializeTrigger(suggestion.takeProfit)
        : null,
      takeProfits: suggestion.takeProfits.map(serializeTrigger),
      suggestedTargetUsd: suggestion.suggestedTargetUsd,
      suggestedTargetPrice: suggestion.suggestedTargetPrice.toString(),
      builderCode: suggestion.builderCode,
      reason: suggestion.reason,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not read Phoenix trader state.",
      },
      { status: 502 },
    );
  }
}
