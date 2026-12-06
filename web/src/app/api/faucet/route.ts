import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import bs58 from "bs58";
import { NextRequest, NextResponse } from "next/server";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountInstruction,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
  getMint,
} from "@solana/spl-token";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  Transaction,
} from "@solana/web3.js";
import {
  DEFAULT_TEST_USDC_MINT,
  SOLANA_RPC_URL,
  TEST_USDC_DECIMALS,
} from "@/lib/config";

export const dynamic = "force-dynamic";

const MAX_FAUCET_TEST_USDC = 500;

function loadFaucetAuthority(): Keypair | null {
  const raw = process.env.FAUCET_AUTHORITY_KEYPAIR?.trim();
  if (raw) {
    if (raw.startsWith("[")) {
      const bytes = JSON.parse(raw) as number[];
      return Keypair.fromSecretKey(Uint8Array.from(bytes));
    }
    return Keypair.fromSecretKey(bs58.decode(raw));
  }

  // Optional local development fallback (never bundled, ignored if missing)
  const localKeypairPath = path.resolve(
    process.cwd(),
    "../keypairs/devnet-deployer.json",
  );
  if (existsSync(localKeypairPath)) {
    const bytes = JSON.parse(readFileSync(localKeypairPath, "utf8")) as number[];
    return Keypair.fromSecretKey(Uint8Array.from(bytes));
  }

  return null;
}

export async function POST(request: NextRequest) {
  let body: { wallet?: string; mint?: string; amount?: number };
  try {
    body = (await request.json()) as {
      wallet?: string;
      mint?: string;
      amount?: number;
    };
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!body.wallet) {
    return NextResponse.json(
      { error: "Connect a Solana devnet wallet first." },
      { status: 400 },
    );
  }

  let recipient: PublicKey;
  let mint: PublicKey;
  try {
    recipient = new PublicKey(body.wallet);
    mint = new PublicKey(body.mint || DEFAULT_TEST_USDC_MINT);
  } catch {
    return NextResponse.json(
      { error: "Invalid wallet or test USDC mint address." },
      { status: 400 },
    );
  }

  const requestedAmount = Math.min(
    MAX_FAUCET_TEST_USDC,
    Math.max(1, Math.floor(Number(body.amount ?? 100))),
  );
  const amountBaseUnits =
    BigInt(requestedAmount) * 10n ** BigInt(TEST_USDC_DECIMALS);

  let authority: Keypair | null;
  try {
    authority = loadFaucetAuthority();
  } catch {
    return NextResponse.json(
      {
        error: "FAUCET_AUTHORITY_KEYPAIR is malformed on the server.",
        hint: "Provide a JSON 64-byte array or base58 secret key in Vercel environment variables.",
      },
      { status: 500 },
    );
  }

  if (!authority) {
    return NextResponse.json(
      {
        error: "Test USDC faucet keypair is not configured on this deployment yet.",
        hint: "Set FAUCET_AUTHORITY_KEYPAIR in Vercel environment variables, or click 'Open demo pool' on the Pools page to create a pool with 1,000 test USDC minted directly to your wallet.",
      },
      { status: 503 },
    );
  }

  try {
    const rpcUrl = (
      process.env.HELIUS_RPC_URL?.trim() || SOLANA_RPC_URL
    ).replace("mainnet.helius-rpc.com", "devnet.helius-rpc.com");
    const connection = new Connection(rpcUrl, "confirmed");
    const mintInfo = await getMint(connection, mint, "confirmed");
    if (
      !mintInfo.mintAuthority ||
      !mintInfo.mintAuthority.equals(authority.publicKey)
    ) {
      return NextResponse.json(
        {
          error:
            "This deployment's faucet authority cannot mint tokens for this pool's test USDC mint.",
          hint: `Faucet authority is ${authority.publicKey.toBase58().slice(0, 6)}..., while this pool mint is controlled by ${mintInfo.mintAuthority ? `${mintInfo.mintAuthority.toBase58().slice(0, 6)}...` : "no authority"}.`,
        },
        { status: 400 },
      );
    }

    const ata = getAssociatedTokenAddressSync(
      mint,
      recipient,
      false,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );
    const [ataInfo, authorityBalance, latest] = await Promise.all([
      connection.getAccountInfo(ata, "confirmed"),
      connection.getBalance(authority.publicKey, "confirmed"),
      connection.getLatestBlockhash("finalized"),
    ]);

    const serverCanPay = authorityBalance >= 0.01 * LAMPORTS_PER_SOL;
    const feePayer = serverCanPay ? authority.publicKey : recipient;

    const tx = new Transaction();
    if (!ataInfo) {
      tx.add(
        createAssociatedTokenAccountInstruction(
          feePayer,
          ata,
          recipient,
          mint,
          TOKEN_PROGRAM_ID,
          ASSOCIATED_TOKEN_PROGRAM_ID,
        ),
      );
    }
    tx.add(
      createMintToInstruction(
        mint,
        ata,
        authority.publicKey,
        amountBaseUnits,
        [],
        TOKEN_PROGRAM_ID,
      ),
    );
    tx.recentBlockhash = latest.blockhash;
    tx.feePayer = feePayer;

    if (serverCanPay) {
      tx.sign(authority);
      const signature = await connection.sendRawTransaction(tx.serialize(), {
        skipPreflight: false,
      });
      await connection.confirmTransaction(
        {
          signature,
          blockhash: latest.blockhash,
          lastValidBlockHeight: latest.lastValidBlockHeight,
        },
        "confirmed",
      );
      return NextResponse.json({
        ok: true,
        signature,
        amountFormatted: `${requestedAmount}.00`,
      });
    }

    tx.partialSign(authority);
    return NextResponse.json({
      ok: true,
      partiallySignedTx: tx
        .serialize({ requireAllSignatures: false })
        .toString("base64"),
      amountFormatted: `${requestedAmount}.00`,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not mint test USDC on Solana devnet.",
      },
      { status: 500 },
    );
  }
}
