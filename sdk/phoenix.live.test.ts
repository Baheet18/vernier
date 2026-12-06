import assert from "node:assert/strict";
import test from "node:test";
import { suggestPoolEntry } from "./phoenix.ts";

test("live Phoenix SOL market and empty-or-real trader state", { skip: !process.env.PHOENIX_LIVE }, async () => {
  const suggestion = await suggestPoolEntry("11111111111111111111111111111111");
  assert.equal(suggestion.symbol, "SOL");
  assert.equal(suggestion.takeProfit, null);
  assert.ok(suggestion.markPriceUsd > 0);
  assert.ok(suggestion.suggestedTargetPrice > 0n);
});
