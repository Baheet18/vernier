import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { expNegFp, FP, lnFp, score } from "./math.ts";

const vectors = JSON.parse(readFileSync(new URL("./vectors.json", import.meta.url), "utf8")) as Array<{
  target: string;
  settle: string;
  stake: string;
  sigma: number;
  z: string;
  expNeg: string;
  bonusBps: number;
  weight: string;
}>;

test("typescript score matches the rust fixed-point vectors", () => {
  for (const row of vectors) {
    const got = score(BigInt(row.target), BigInt(row.settle), BigInt(row.stake), row.sigma, 2_500, 15_000);
    assert.equal(got.zFp, BigInt(row.z));
    assert.equal(got.expNegFp, BigInt(row.expNeg));
    assert.equal(got.bonusBps, row.bonusBps);
    assert.equal(got.weight, BigInt(row.weight));
  }
});

test("ln and exp stay within 0.01 percent of Math.log and Math.exp", () => {
  const xs = [2n, 3n, 10n, 1_000_000n, 6_952_000_000n, 15_000_000_000n, 2n ** 32n];
  for (const x of xs) {
    const got = Number(lnFp(x)) / Number(FP);
    const expect = Math.log(Number(x));
    assert.ok(Math.abs(got - expect) / expect < 0.0001, `ln(${x}) ${got} vs ${expect}`);
  }
  for (const z of [0, 0.01, 0.25, 0.663, 1.32, 2.5, 5, 9.32, 12, 20]) {
    const zFp = BigInt(Math.round(z * Number(FP)));
    const got = Number(expNegFp(zFp)) / Number(FP);
    const expect = Math.exp(-z);
    const rel = Math.abs(got - expect) / expect;
    assert.ok(rel < 0.0001, `exp(-${z}) rel ${rel}`);
  }
});
