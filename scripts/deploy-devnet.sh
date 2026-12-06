#!/usr/bin/env bash
# Deploy precision-pools to devnet with the local keypairs. Never prints secrets.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

export PATH="${HOME}/.local/share/solana/install/active_release/bin:${HOME}/.local/bin:${PATH}"

mkdir -p keypairs
if [[ ! -f keypairs/program-keypair.json ]]; then
  solana-keygen new --no-bip39-passphrase --force -o keypairs/program-keypair.json >/dev/null
  echo "Generated a new program keypair. Update declare_id!, Anchor.toml and sdk/codec.ts to:"
  solana-keygen pubkey keypairs/program-keypair.json
fi
if [[ ! -f keypairs/devnet-deployer.json ]]; then
  solana-keygen new --no-bip39-passphrase --force -o keypairs/devnet-deployer.json >/dev/null
fi

solana config set --url https://api.devnet.solana.com >/dev/null
DEPLOYER="$(solana-keygen pubkey keypairs/devnet-deployer.json)"
PROGRAM_ID="$(solana-keygen pubkey keypairs/program-keypair.json)"
echo "Deployer ${DEPLOYER}"
echo "Program  ${PROGRAM_ID}"

FUNDED=0
for attempt in 1 2 3 4; do
  BALANCE="$(solana balance keypairs/devnet-deployer.json --url https://api.devnet.solana.com | awk '{print $1}')"
  echo "Balance ${BALANCE} SOL"
  if python3 -c "import sys; sys.exit(0 if float(sys.argv[1]) >= 0.75 else 1)" "$BALANCE"; then
    FUNDED=1
    break
  fi
  echo "Requesting a devnet airdrop (attempt ${attempt})"
  if ! solana airdrop 1 "$DEPLOYER" --url https://api.devnet.solana.com; then
    echo "The public devnet RPC faucet is closed (HTTP 410). solana airdrop cannot fund this wallet."
    break
  fi
done

if [[ "$FUNDED" -ne 1 ]]; then
  echo "Deployer ${DEPLOYER} does not have enough devnet SOL to pay program rent (about 0.7 SOL, plus a temporary buffer)."
  echo "Fund it, then re-run this script. Options:"
  echo "  https://faucet.solana.com/?walletAddress=${DEPLOYER}&amount=2"
  echo "  devnet-pow is the documented programmatic faucet, but crate 0.1.4 does not build on Rust 1.97."
  exit 1
fi

anchor build
cp keypairs/program-keypair.json target/deploy/precision_pools-keypair.json
solana program deploy target/deploy/precision_pools.so \
  --program-id keypairs/program-keypair.json \
  --keypair keypairs/devnet-deployer.json \
  --url https://api.devnet.solana.com

echo "Deployed ${PROGRAM_ID}"
echo "https://explorer.solana.com/address/${PROGRAM_ID}?cluster=devnet"
