import { Connection, Keypair, PublicKey, type Signer, type Transaction, type VersionedTransaction } from "@solana/web3.js";
import { SOL_USD_FEED_HEX, type HermesUpdate } from "./hermes.ts";

const FEED_KEY = `0x${SOL_USD_FEED_HEX}`;

/**
 * Posts the signed Hermes update through the Pyth Solana receiver and appends
 * the pool's settle instruction in the same transaction. Full guardian
 * verification is tried first. If that transaction is too large, the receiver's
 * five-signature partial post is used. The program accepts both.
 */
export async function postUpdateAndSettle(
  connection: Connection,
  payer: Keypair,
  update: HermesUpdate,
  settleInstruction: (priceUpdate: PublicKey) => import("@solana/web3.js").TransactionInstruction,
): Promise<string[]> {
  const { PythSolanaReceiver } = await import("@pythnetwork/pyth-solana-receiver");
  const receiver = new PythSolanaReceiver({ connection, wallet: asWallet(payer) });
  try {
    return await send(receiver, payer, update.binary, false, settleInstruction);
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    if (!/too large|VersionedTransaction|encode|size/i.test(text)) throw error;
    return send(receiver, payer, update.binary, true, settleInstruction);
  }
}

async function send(
  receiver: {
    newTransactionBuilder: (config: { closeUpdateAccounts?: boolean }) => {
      addPostPriceUpdates: (data: string[]) => Promise<void>;
      addPostPartiallyVerifiedPriceUpdates: (data: string[]) => Promise<void>;
      addPriceConsumerInstructions: (
        build: (getPriceUpdateAccount: (feedId: string) => PublicKey) => Promise<Array<{ instruction: import("@solana/web3.js").TransactionInstruction; signers: Signer[] }>>,
      ) => Promise<void>;
      buildVersionedTransactions: (args: { computeUnitPriceMicroLamports: number }) => Promise<Array<{ tx: VersionedTransaction; signers: Signer[] }>>;
    };
    provider: { sendAll: (txs: Array<{ tx: VersionedTransaction; signers: Signer[] }>) => Promise<string[]> };
  },
  payer: Keypair,
  binary: string[],
  partial: boolean,
  settleInstruction: (priceUpdate: PublicKey) => import("@solana/web3.js").TransactionInstruction,
): Promise<string[]> {
  const builder = receiver.newTransactionBuilder({ closeUpdateAccounts: true });
  if (partial) await builder.addPostPartiallyVerifiedPriceUpdates(binary);
  else await builder.addPostPriceUpdates(binary);
  await builder.addPriceConsumerInstructions(async (getPriceUpdateAccount) => [
    { instruction: settleInstruction(getPriceUpdateAccount(FEED_KEY)), signers: [] },
  ]);
  const txs = await builder.buildVersionedTransactions({ computeUnitPriceMicroLamports: 1 });
  return receiver.provider.sendAll(txs);
}

function asWallet(payer: Keypair) {
  return {
    publicKey: payer.publicKey,
    signTransaction: async <T extends Transaction | VersionedTransaction>(tx: T): Promise<T> => {
      sign(tx, payer);
      return tx;
    },
    signAllTransactions: async <T extends Transaction | VersionedTransaction>(txs: T[]): Promise<T[]> => {
      for (const tx of txs) sign(tx, payer);
      return txs;
    },
  };
}

function sign(tx: Transaction | VersionedTransaction, payer: Keypair) {
  if ("version" in tx) tx.sign([payer]);
  else tx.partialSign(payer);
}
