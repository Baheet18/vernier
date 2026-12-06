import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const ALLOWED_METHODS = new Set([
  "getAccountInfo",
  "getMultipleAccounts",
  "getProgramAccounts",
  "getBalance",
  "getTokenAccountBalance",
  "getTokenAccountsByOwner",
  "getLatestBlockhash",
  "getBlockHeight",
  "getSlot",
  "getBlockTime",
  "getMinimumBalanceForRentExemption",
  "getSignatureStatuses",
  "getTransaction",
  "simulateTransaction",
  "sendTransaction",
  "getFeeForMessage",
  "getEpochInfo",
  "getRecentPrioritizationFees",
  "isBlockhashValid",
  "getVersion",
  "getGenesisHash",
]);

function resolveDevnetRpcUrl(): string {
  const raw =
    process.env.HELIUS_RPC_URL?.trim() ||
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL?.trim() ||
    "https://api.devnet.solana.com";
  // Enforce devnet-only even if a mainnet Helius hostname was pasted by mistake
  return raw.replace("mainnet.helius-rpc.com", "devnet.helius-rpc.com");
}

function isAllowedPayload(payload: unknown): boolean {
  if (Array.isArray(payload)) {
    if (payload.length === 0 || payload.length > 25) return false;
    return payload.every(
      (item) =>
        item &&
        typeof item === "object" &&
        typeof (item as { method?: unknown }).method === "string" &&
        ALLOWED_METHODS.has((item as { method: string }).method),
    );
  }
  if (payload && typeof payload === "object") {
    const method = (payload as { method?: unknown }).method;
    return typeof method === "string" && ALLOWED_METHODS.has(method);
  }
  return false;
}

export async function POST(request: NextRequest) {
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON-RPC request body." },
      { status: 400 },
    );
  }

  if (!isAllowedPayload(payload)) {
    return NextResponse.json(
      { error: "Unsupported or disallowed Solana RPC method." },
      { status: 403 },
    );
  }

  const upstream = resolveDevnetRpcUrl();
  try {
    const res = await fetch(upstream, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      cache: "no-store",
    });

    const bodyText = await res.text();
    return new NextResponse(bodyText, {
      status: res.status,
      headers: {
        "content-type": res.headers.get("content-type") || "application/json",
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Solana devnet RPC upstream failed.",
      },
      { status: 502 },
    );
  }
}
