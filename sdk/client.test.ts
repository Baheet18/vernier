import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { PrecisionPoolClient } from "./client.ts";
import { sighash } from "./codec.ts";
import { AlreadyEnteredError } from "./errors.ts";

test("instruction discriminators match the Anchor IDL", () => {
  const idl = JSON.parse(readFileSync(new URL("./idl/precision_pools.json", import.meta.url), "utf8")) as {
    instructions: Array<{ name: string; discriminator: number[] }>;
  };
  for (const ix of idl.instructions) {
    assert.deepEqual([...sighash(ix.name)], ix.discriminator, ix.name);
  }
});

test("an existing entry is reported as a typed message", async () => {
  const connection = {
    getAccountInfo: async () => ({ data: Buffer.from([1, 2, 3]) }),
  } as unknown as Connection;
  const client = new PrecisionPoolClient(connection);
  const user = Keypair.generate();
  await assert.rejects(
    () => client.enterPool(user, PublicKey.unique(), PublicKey.unique(), PublicKey.unique(), {
      targetPrice: 1n,
      stake: 1n,
      builderCode: "DIRECT",
    }),
    (error: unknown) => {
      assert.ok(error instanceof AlreadyEnteredError);
      assert.equal(error.message, "You already have an entry in this pool");
      return true;
    },
  );
});
