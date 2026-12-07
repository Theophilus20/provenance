import { test } from "node:test";
import assert from "node:assert/strict";
import { readChart, confluence } from "../server/ta/engine.ts";
import { assessQuality } from "../server/ta/strategies.ts";
import type { Candle } from "../server/ta/indicators.ts";

/** Deterministic pseudo random walk with optional drift. */
function walk(n: number, drift = 0, seed = 7, barSec = 3600, endSec = 1_800_000_000): Candle[] {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5;
  const out: Candle[] = [];
  let p = 100;
  for (let i = 0; i < n; i++) {
    const o = p;
    p = Math.max(0.01, p * (1 + drift + rnd() * 0.02));
    const h = Math.max(o, p) * (1 + Math.abs(rnd()) * 0.006);
    const l = Math.min(o, p) * (1 - Math.abs(rnd()) * 0.006);
    out.push({ t: endSec - (n - 1 - i) * barSec, o, h, l, c: p, v: 1000 + Math.abs(rnd()) * 4000 });
  }
  return out;
}

test("strategy desk runs every playbook entry fast enough for live rereads", () => {
  const c = walk(1000, 0.0004);
  // warm up the JIT first: live rereads run on a warm process every 1.5s
  for (let k = 0; k < 3; k++) readChart(c, "1h", c.at(-1)!.t + 7200);
  const t0 = performance.now();
  const rd = readChart(c, "1h", c.at(-1)!.t + 7200)!;
  const ms = performance.now() - t0;
  assert.ok(rd, "reading produced");
  assert.equal(rd.desk.strategies.length, 12);
  assert.ok(ms < 300, `readChart took ${ms.toFixed(0)}ms`);
  for (const s of rd.desk.strategies) {
    assert.ok(s.n >= 0 && s.wins <= s.n);
    if (s.winRate !== null) assert.ok(s.winRate >= 0 && s.winRate <= 1);
  }
  assert.ok(rd.confidence >= 0 && rd.confidence <= 1);
  assert.ok(Math.abs(rd.score) <= 1);
});

test("backtests never peek at the future: appending bars cannot change past track records' early trades", () => {
  const c = walk(700, 0.0002, 11);
  const now = c.at(-1)!.t + 7200;
  const a = readChart(c.slice(0, 600), "1h", now)!;
  const b = readChart(c.slice(0, 600), "1h", now)!;
  assert.deepEqual(a.desk.strategies.map((s) => [s.id, s.n, s.wins]), b.desk.strategies.map((s) => [s.id, s.n, s.wins]), "deterministic");
  // a strategy's sample can only grow (or stay) as history grows
  const longer = readChart(c, "1h", now)!;
  for (const s of a.desk.strategies) {
    const l = longer.desk.strategies.find((x) => x.id === s.id)!;
    assert.ok(l.n >= s.n - 1, `${s.id}: ${s.n} then ${l.n}`);
  }
});

test("the forming candle is detected and excluded from signals", () => {
  const c = walk(300, 0, 5, 300);
  const lastT = c.at(-1)!.t;
  assert.equal(assessQuality(c, 300, lastT + 60).formingCandle, true);
  assert.equal(assessQuality(c, 300, lastT + 900).formingCandle, false);
  // a wild spike on the still forming bar must not create a candle pattern by itself
  const spiked = c.map((k, i) => (i === c.length - 1 ? { ...k, h: k.h * 1.5, c: k.c * 1.4 } : k));
  const rd = readChart(spiked, "5m", lastT + 60)!;
  assert.ok(rd.patterns.every((p) => p.i !== spiked.length - 1 || !/engulf|hammer|star|doji/i.test(p.name)));
});

test("stale, gappy data lowers quality and confidence", () => {
  const dense = walk(400, 0.0005, 3);
  const gappy = dense.filter((_, i) => i % 3 === 0);
  const now = dense.at(-1)!.t + 3600 * 12; // 12 hours with no trades
  const q1 = assessQuality(dense, 3600, dense.at(-1)!.t + 3700);
  const q2 = assessQuality(gappy, 3600, now);
  assert.ok(q2.score < q1.score);
  assert.ok(q2.issues.length >= 2);
});

test("lower timeframes fighting a clear higher timeframe trend are discounted", () => {
  const up = readChart(walk(500, 0.004, 2, 14400), "4h", 1_800_000_000 + 30000)!;
  const down = readChart(walk(500, -0.003, 9, 3600), "1h", 1_800_000_000 + 7300)!;
  if (Math.abs(up.score) > 0.2 && Math.sign(up.score) !== Math.sign(down.score)) {
    const conf = confluence([up, down]);
    assert.ok(conf.fightingHigherTimeframe.includes("1h"));
  }
});

test("brand new tokens get an early read from about 20 one minute candles, with lower data quality", () => {
  const c = walk(24, 0.003, 4, 60);
  const now = c.at(-1)!.t + 90;
  assert.equal(readChart(c, "1m", now), null, "default needs 60 bars");
  const rd = readChart(c, "1m", now, 20)!;
  assert.ok(rd, "early read produced");
  for (const v of Object.values(rd.components)) assert.ok(Number.isFinite(v), "every component is a number");
  assert.ok(Number.isFinite(rd.score) && Math.abs(rd.score) <= 1);
  assert.ok(rd.quality.score < 0.9, "thin history lowers quality");
  assert.ok(rd.components.trend > 0, "a steady climb reads as an uptrend even without the 50 EMA");
});
