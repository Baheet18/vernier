# Vernier Web App (Solana Devnet)

Next.js frontend for **Vernier** (live at https://vernier-solana.vercel.app), built on the existing TypeScript SDK in `../sdk/`. Closer earns more.

## Local development

```bash
cd web
cp .env.example .env.local
npm install
npm run dev
```

Open `http://localhost:3000`.

## Environment variables

- `HELIUS_RPC_URL`: Server-only Solana devnet RPC URL used by `/api/rpc` so API keys never ship to the browser.
- `NEXT_PUBLIC_SOLANA_RPC_URL`: Optional fallback devnet RPC endpoint when running without `/api/rpc` (defaults to `https://api.devnet.solana.com`).
- `NEXT_PUBLIC_TEST_USDC_MINT`: Default 6-decimal devnet test USDC mint (defaults to `GpPS7fywMeTbRGVmYSB3wrfhfUfHFDyxnoJtWwmn7CFu`).
- `NEXT_PUBLIC_FEATURED_POOL`: Default weekly pool shown on the Phoenix plug-in page.
- `FAUCET_AUTHORITY_KEYPAIR`: Server-only secret key (64-byte JSON array or base58 string) for the test USDC mint authority used by `POST /api/faucet`. Never prefix this with `NEXT_PUBLIC_`.

`PYTH_API_KEY` is never used in the frontend. Settlement remains a server-side script from the repository root:

```bash
PYTH_API_KEY=... npm run settle -- <pool-address>
```

## Deploying to Vercel

1. Push `main` to GitHub (`https://github.com/Baheet18/vernier`).
2. Import `Baheet18/vernier` in Vercel and set **Root Directory** to `web` (leave "Include source files outside of the Root Directory" enabled so `../sdk/` resolves during build).
3. Add `HELIUS_RPC_URL` and optional `FAUCET_AUTHORITY_KEYPAIR` as Server-only environment variables in Vercel Project Settings.
4. Deploy to publish to https://vernier-solana.vercel.app.
