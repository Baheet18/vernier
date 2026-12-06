import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseMarkPrice, parseTakeProfits, resolveSolMarket, ticksToUsd } from "./phoenix.ts";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));

test("SOL ticks convert with the live tick size", () => {
  const market = fixture("sol-market.json");
  assert.equal(ticksToUsd(6910n, BigInt(market.tickSize), market.baseLotsDecimals), 69.1);
  assert.equal(ticksToUsd(6952n, 100n, 2), 69.52);
});

test("saved Phoenix responses keep the shapes checked on 3 Dec 2026", () => {
  const markets = [fixture("sol-market.json")];
  const market = resolveSolMarket(markets);
  assert.equal(market.symbol, "SOL");
  assert.equal(market.baseLotsDecimals, 2);
  const mark = parseMarkPrice(fixture("sol-mark-price.json"));
  assert.equal(typeof mark.priceUsd, "number");
  assert.equal(mark.symbol, "SOL");
  const empty = parseTakeProfits(fixture("empty-trader-state.json"), market);
  assert.deepEqual(empty, []);
});

test("take-profit triggers are read from the canonical subaccount list", () => {
  const market = resolveSolMarket([fixture("sol-market.json")]);
  const state = {
    snapshot: {
      subaccounts: [
        {
          subaccountIndex: 0,
          triggers: [
            {
              symbol: "SOL",
              takeProfitTriggers: [
                {
                  takeProfitId: "tp-1",
                  status: "active",
                  trigger: {
                    triggerPriceTicks: "7200",
                    executionPriceTicks: "7200",
                    side: "ask",
                    kind: "ioc",
                  },
                },
                {
                  takeProfitId: "tp-old",
                  status: "filled",
                  trigger: { triggerPriceTicks: "100", executionPriceTicks: "100", side: "ask", kind: "ioc" },
                },
              ],
              stopLossTriggers: [],
            },
          ],
        },
      ],
    },
  };
  const triggers = parseTakeProfits(state, market);
  assert.equal(triggers.length, 1);
  assert.equal(triggers[0]?.triggerPriceUsd, 72);
  assert.equal(triggers[0]?.source, "triggers");
});
