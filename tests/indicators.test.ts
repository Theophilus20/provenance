import { test } from "node:test";
import assert from "node:assert/strict";
import { ema, sma, rsi, atr, bollinger, linreg } from "../server/ta/indicators.ts";
import { readChart, tradePlan } from "../server/ta/engine.ts";

test("sma and ema warm up correctly", () => {
  const x = [1, 2, 3, 4, 5, 6];
  assert.deepEqual(sma(x, 3).slice(2), [2, 3, 4, 5]);
  const e = ema(x, 3);
  assert.ok(Number.isNaN(e[1]));
  assert.equal(e[2], 2); // seeded with SMA
  assert.equal(e[3], 3); // 4*0.5 + 2*0.5
});

test("RSI is 100 on a monotonic rise and ~0 on a monotonic fall", () => {
  const up = Array.from({ length: 30 }, (_, i) => 10 + i);
  const down = up.slice().reverse();
  assert.equal(rsi(up, 14).at(-1), 100);
  assert.ok((rsi(down, 14).at(-1) as number) < 1);
});

test("ATR equals range for constant-range candles", () => {
  const c = Array.from({ length: 30 }, (_, i) => ({ t: i, o: 10, h: 11, l: 9, c: 10, v: 1 }));
  assert.ok(Math.abs((atr(c, 14).at(-1) as number) - 2) < 1e-9);
});

test("Bollinger bands are symmetric around the mean", () => {
  const x = Array.from({ length: 40 }, (_, i) => 100 + Math.sin(i));
  const b = bollinger(x, 20, 2);
  const i = 39;
  assert.ok(Math.abs(b.upper[i] - b.mid[i] - (b.mid[i] - b.lower[i])) < 1e-9);
});

test("linreg recovers a line", () => {
  const r = linreg([0, 1, 2, 3], [1, 3, 5, 7]);
  assert.equal(r.slope, 2);
  assert.equal(r.intercept, 1);
  assert.equal(r.r2, 1);
});

test("chart reader reads a clean uptrend as bullish and builds a long plan", () => {
  const c = Array.from({ length: 220 }, (_, i) => {
    const base = 100 + i * 0.5 + Math.sin(i / 3) * 1.5;
    return { t: i * 3600, o: base - 0.3, h: base + 1, l: base - 1, c: base + 0.3, v: 1000 + (i % 7) * 50 };
  });
  const rd = readChart(c, "1h")!;
  assert.ok(rd, "reading produced");
  assert.equal(rd.bias, "bullish");
  assert.ok(rd.trend.emaStack.includes("bull"));
  const plan = tradePlan(rd);
  assert.ok(plan.stop < plan.entry && plan.targets[0].price > plan.entry);
});

test("chart reader refuses to read with too little history", () => {
  const c = Array.from({ length: 20 }, (_, i) => ({ t: i, o: 1, h: 1.1, l: 0.9, c: 1, v: 1 }));
  assert.equal(readChart(c, "1h"), null);
});
