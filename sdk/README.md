# Vernier Builder SDK (`sdk/`)

TypeScript SDK for embedding Vernier exact-price precision pools into perpetual exchanges, Solana wallets, trading bots, and crypto research posts. Every entry carries a 16-byte on-chain `builder_code` (`fee_bps` is initialised to 0 in V1 and ready for automated fee splits in V2).

Live devnet app: https://vernier-solana.vercel.app
Program ID (Solana Devnet): `qJuxmeLCLwMwjQCAnan2GAanW4cU6DRqEsYEWf5yZj5`

---

## 5-Line Quickstart (`prepareBuilderEntry` + Phoenix Adapter)

`prepareBuilderEntry` fetches the on-chain pool state, automatically derives the pool `vault` PDA, `entry` PDA, and the user's USDC Associated Token Account (`userToken`), runs the local fixed-point payout simulation (`crates/precision-math` mirror), and returns a ready-to-sign `TransactionInstruction` tagged with your `builderCode`:

```ts
import { Connection, Transaction } from "@solana/web3.js";
import { prepareBuilderEntry, suggestPoolEntry } from "./index.ts";

const suggestion = await suggestPoolEntry(traderWallet, undefined, "MY_VENUE");
const prepared = await prepareBuilderEntry({
  connection: new Connection("https://api.devnet.solana.com", "confirmed"),
  pool: "6URwTqu2A6CfgKajeQ2J34xjz2EABTnC3hvQGVHok5qa",
  userWallet: traderWallet,
  targetUsd: suggestion.suggestedTargetUsd,
  stakeUsdc: 25,
  builderCode: suggestion.builderCode, // 16-byte on-chain attribution
});

console.log(prepared.simulation.estimatedMultiplier, prepared.simulation.inExactZone);
const tx = new Transaction().add(prepared.instruction); // hand to wallet adapter to sign
```

### What `prepareBuilderEntry` returns

- `instruction`: Ready-to-sign `enter_pool` `TransactionInstruction` tagged with `builderCode`.
- `accounts`: Derived `{ pool, vault, entry, userWallet, userToken, usdcMint }` public keys.
- `simulation`: Local fixed-point readout (`estimatedMultiplier`, `estimatedPayoutUsdc`, `inExactZone`, `bonusMultiplier`, `exactZoneLowUsd`, `exactZoneHighUsd`, `projectedPotUsdc`).
- `pool`: Decoded on-chain `PoolAccount`.

### Read-Only Phoenix Adapter (`suggestPoolEntry`)

`suggestPoolEntry(trader?, baseUrl?, builderCode?)` reads Phoenix mainnet public REST endpoints (`https://perp-api.phoenix.trade`) without ever signing or sending transactions on Phoenix:

- Returns `takeProfit` (the primary active SOL-PERP trigger) **and** `takeProfits` (all active triggers across subaccounts).
- Falls back cleanly to the live SOL mark price when the wallet has no active take-profit.
- Accepts a custom `builderCode` override (defaults to `"PHOENIX_PLUGIN"`).

---

## 1-Line Embed URLs (`buildEmbedUrl`)

For blogs, newsletters, Telegram bots, or wallet notifications that want to deep-link users directly into a pre-filled Vernier pool ticket:

```ts
import { buildEmbedUrl } from "./builder.ts";

const url = buildEmbedUrl({
  baseUrl: "https://vernier-solana.vercel.app",
  pool: "6URwTqu2A6CfgKajeQ2J34xjz2EABTnC3hvQGVHok5qa",
  targetUsd: 72.5,
  stakeUsdc: 25,
  builderCode: "RESEARCH_FEED",
});
// -> https://vernier-solana.vercel.app/markets/6URwTqu2...?target=72.50&stake=25&builderCode=RESEARCH_FEED
```

---

## Running the Deterministic Tests

From the repository root:

```bash
npm test
```

This runs Node's built-in test runner (`node --import tsx --test`) across:

- `sdk/math.test.ts` — verifies TypeScript fixed-point `ln`, `exp(-z)`, and scoring weights match the Rust `crates/precision-math` test vectors within `0.01%`.
- `sdk/client.test.ts` — checks Anchor instruction discriminators against the IDL and verifies duplicate entries surface `AlreadyEnteredError`.
- `sdk/phoenix.test.ts` — validates tick-to-USD conversion and canonical Phoenix trigger parsing against saved API fixtures.

To test against the live Phoenix public API:

```bash
PHOENIX_LIVE=1 npm run test:phoenix-live
```

> **Browser bundlers (Next.js / Vite):** Import browser modules directly (`./builder.ts`, `./client.ts`, `./codec.ts`, `./errors.ts`, `./math.ts`, `./phoenix.ts`) rather than `./index.ts`, which also exports the Node-only Pyth Hermes settlement helper (`postUpdateAndSettle`).
