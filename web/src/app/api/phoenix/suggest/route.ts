import { NextRequest, NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { suggestPoolEntry } from "@sdk/phoenix.ts";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const traderParam = request.nextUrl.searchParams.get("trader")?.trim() || "";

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
    const suggestion = await suggestPoolEntry(validatedTrader);
    return NextResponse.json({
      symbol: suggestion.symbol,
      marketPubkey: suggestion.marketPubkey,
      markPriceUsd: suggestion.markPriceUsd,
      takeProfit: suggestion.takeProfit
        ? {
            symbol: suggestion.takeProfit.symbol,
            subaccountIndex: suggestion.takeProfit.subaccountIndex,
            takeProfitId: suggestion.takeProfit.takeProfitId,
            status: suggestion.takeProfit.status,
            triggerPriceTicks: suggestion.takeProfit.triggerPriceTicks.toString(),
            triggerPriceUsd: suggestion.takeProfit.triggerPriceUsd,
            executionPriceTicks: suggestion.takeProfit.executionPriceTicks.toString(),
            side: suggestion.takeProfit.side,
            source: suggestion.takeProfit.source,
          }
        : null,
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
