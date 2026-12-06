# Precision Pools Web App (Solana Devnet)

Next.js frontend for Precision Pools, built on the existing TypeScript SDK in `../sdk/`. Closer earns more.

## Local development

```bash
cd web
cp .env.example .env.local
npm install
npm run dev
```

Open `http://localhost:3000`.

## Environment variables

- `NEXT_PUBLIC_SOLANA_RPC_URL`: Solana devnet RPC endpoint (defaults to `https://api.devnet.solana.com`).
- `NEXT_PUBLIC_TEST_USDC_MINT`: Default 6-decimal devnet test USDC mint (defaults to `GpPS7fywMeTbRGVmYSB3wrfhfUfHFDyxnoJtWwmn7CFu`).
- `NEXT_PUBLIC_FEATURED_POOL`: Default weekly pool shown on the Phoenix plug-in page.
- `FAUCET_AUTHORITY_KEYPAIR`: Server-only secret key (64-byte JSON array or base58 string) for the test USDC mint authority used by `POST /api/faucet`. Never prefix this with `NEXT_PUBLIC_`.

`PYTH_API_KEY` is never used in the frontend. Settlement remains a server-side script from the repository root:

```bash
PYTH_API_KEY=... npm run settle -- <pool-address>
```

## Deploying to Vercel

1. Push this branch (`cursor/precision-pools-protocol-f67b`) to GitHub (`Baheet18/precision-pools`).
2. Import `Baheet18/precision-pools` in Vercel and set **Root Directory** to `web` (leave "Include source files outside of the Root Directory" enabled so `../sdk/` resolves during build).
3. Add `FAUCET_AUTHORITY_KEYPAIR` as a Server-only environment variable in Vercel Project Settings (along with optional `NEXT_PUBLIC_SOLANA_RPC_URL` if using a dedicated devnet RPC).
4. Deploy to generate a live preview URL.
