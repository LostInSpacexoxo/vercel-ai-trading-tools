import test from "node:test";
import assert from "node:assert/strict";
import { walk, round, rules, book } from "../dist/math.js";

const levels = book(
  {
    bids: [
      ["0.09", "0.2"],
      ["0.08", "0.1"],
    ],
    asks: [
      ["0.1", "0.1"],
      ["0.11", "0.2"],
    ],
  },
  2,
);
test("base sizes, partial fills and slippage use decimal arithmetic", () => {
  assert.deepEqual(walk(levels, "buy", "0.2"), {
    filledSize: "0.2",
    worstPrice: "0.11",
    vwap: "0.105",
    slippageBps: "500",
    complete: true,
  });
  const sell = walk(levels, "sell", "0.35");
  assert.equal(sell.complete, false);
  assert.equal(sell.filledSize, "0.3");
  assert.equal(sell.worstPrice, "0.08");
  assert.ok(sell.slippageBps.startsWith("370.37"));
});
test("round to non-power-of-ten ticks and contract lots, enforce minimums", () => {
  const r = rules("0.05", "2", "1", "2", "0.01");
  assert.equal(round(r, "buy", "0.119", "10.039").price, "10");
  assert.equal(round(r, "sell", "0.119", "10.039").price, "10.05");
  assert.equal(round(r, "buy", "0.119", "10.039").quantity, "0.1");
  assert.throws(() => round(r, "buy", "0.09", "10.039"));
  assert.throws(() => rules("0", "1"));
});
