import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyClaims } from "../server/reasoning/grounding.ts";
import type { Evidence } from "../server/lineage.ts";

const ev = (id: string, value: number, display: string): Evidence => ({ id, key: id, label: id, value, unit: "usd", display, sourceId: "src_x", observedAt: 0 });
const evidence = [ev("ev_liq", 1640000, "$1.64M"), ev("ev_rsi", 39.41, "39.41")];

test("a claim whose numbers match cited evidence is verified", () => {
  const r = verifyClaims([{ text: "Liquidity is $1.64M and RSI sits at 39.4", evidence_ids: ["ev_liq", "ev_rsi"] }], evidence);
  assert.equal(r.claims[0].verified, true);
  assert.equal(r.score, 1);
});

test("an invented number is rejected", () => {
  const r = verifyClaims([{ text: "Liquidity is $9.9M", evidence_ids: ["ev_liq"] }], evidence);
  assert.equal(r.claims[0].verified, false);
  assert.match(r.claims[0].reason ?? "", /unsupported/);
});

test("a claim without citations is rejected", () => {
  const r = verifyClaims([{ text: "Momentum looks strong", evidence_ids: [] }], evidence);
  assert.equal(r.claims[0].verified, false);
});

const mk = (id: string, value: number | string, display: string, label = id, method?: string): Evidence => ({ id, key: id, label, value, unit: typeof value === "number" ? "score" : "text", display, sourceId: "src_x", observedAt: 0, method });

test("indicator values are checked, not swallowed with the indicator name", () => {
  const e = [mk("ev_adx", 24.64, "24.64"), mk("ev_rsi", 46.23, "46.23")];
  const ok = verifyClaims([{ text: "ADX 24.64 and RSI(14) 46.23 on the 4h", evidence_ids: ["ev_adx", "ev_rsi"] }], e);
  assert.equal(ok.claims[0].verified, true);
  const bad = verifyClaims([{ text: "ADX 31.5 on the 4h", evidence_ids: ["ev_adx"] }], e);
  assert.equal(bad.claims[0].verified, false);
});

test("ranges are not negative numbers, and labels or methods count as support", () => {
  const e = [mk("ev_a", 5.2, "5 bps"), mk("ev_b", 6.3, "6 bps"), mk("ev_max", 5000, "$5.0K", "Largest probed size within 300 bps"), mk("ev_p", "Bullish engulfing", "Bullish engulfing", "pattern", "geometric detector, quality 0.86")];
  const r = verifyClaims([{ text: "Gap is 5-6 bps up to $5K, the largest size within 300 bps; engulfing quality 0.86", evidence_ids: ["ev_a", "ev_b", "ev_max", "ev_p"] }], e);
  assert.equal(r.claims[0].verified, true, r.claims[0].reason);
});
