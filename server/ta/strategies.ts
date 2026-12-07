/**
 * Strategy desk: a playbook of named trading strategies, each validated on the token's OWN history
 * before it is allowed to influence the read.
 *
 * Every strategy is a pure signal function over precomputed series. For each one we walk the series,
 * take every historical signal (non overlapping), and label it with a triple barrier
 * (target 1.5 ATR, stop 1 ATR, time limit H bars). That gives a real win rate and expectancy in R
 * for this exact chart, with a Wilson lower bound so a lucky 3 for 3 never outranks a solid 40 trade record.
 * Only strategies that fire now AND have earned trust on this chart move the score, and the market
 * regime decides which families even apply (trend following in trends, mean reversion in ranges).
 */
import * as I from "./indicators.ts";
import type { Candle } from "./indicators.ts";

export type Family = "trend" | "breakout" | "reversion" | "reversal";
export type Regime = "trending" | "ranging" | "coiling" | "choppy";

export interface StrategyResult {
  id: string;
  name: string;
  family: Family;
  idea: string;
  dir: 1 | -1 | 0; // current signal on the last closed bar (or the one before)
  firedBarsAgo: number | null;
  n: number; // historical non overlapping setups on this chart
  wins: number;
  winRate: number | null;
  wilsonLow: number | null;
  expectancyR: number | null;
  avgBarsHeld: number | null;
  fit: number; // 0..1 how well the current regime suits this family
  weight: number; // signed contribution to the desk score
  verdict: string;
}

export interface DataQuality {
  score: number; // 0..1
  bars: number;
  completeness: number; // share of expected bars actually present (illiquid pools skip empty bars)
  zeroVolumeShare: number;
  staleBars: number; // bars since the last trade printed
  formingCandle: boolean;
  issues: string[];
}

export interface StrategyDesk {
  regime: Regime;
  regimeWhy: string;
  strategies: StrategyResult[];
  active: StrategyResult[];
  score: number; // -1..1
  conviction: number; // 0..1, how much the desk trusts its own call
  quality: DataQuality;
  fib: { swing: "up" | "down"; from: number; to: number; level382: number; level500: number; level618: number; level650: number; inGoldenPocket: boolean } | null;
  anchoredVwap: { price: number; anchor: "swing low" | "swing high"; t: number } | null;
  ichimoku: { tenkan: number; kijun: number; cloudTop: number; cloudBottom: number; position: "above cloud" | "inside cloud" | "below cloud" } | null;
  keltner: { upper: number; lower: number; squeezeOn: boolean } | null;
}

const clamp = (x: number, a = -1, b = 1) => Math.max(a, Math.min(b, Number.isFinite(x) ? x : 0));
const fin = Number.isFinite;

function rollingMax(x: number[], n: number, i: number) {
  let m = -Infinity;
  for (let k = Math.max(0, i - n); k < i; k++) if (x[k] > m) m = x[k];
  return m;
}
function rollingMin(x: number[], n: number, i: number) {
  let m = Infinity;
  for (let k = Math.max(0, i - n); k < i; k++) if (x[k] < m) m = x[k];
  return m;
}
function midpoint(c: Candle[], n: number, i: number) {
  if (i < n - 1) return NaN;
  let hi = -Infinity, lo = Infinity;
  for (let k = i - n + 1; k <= i; k++) (hi = Math.max(hi, c[k].h)), (lo = Math.min(lo, c[k].l));
  return (hi + lo) / 2;
}
/** Wilson score lower bound (z = 1.28, about 80% one sided). */
function wilson(w: number, n: number, z = 1.28) {
  if (!n) return null;
  const p = w / n;
  return (p + (z * z) / (2 * n) - z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
}

export function assessQuality(c: Candle[], barSec: number, nowSec = Date.now() / 1000): DataQuality {
  const n = c.length;
  const span = n > 1 ? (c[n - 1].t - c[0].t) / barSec + 1 : n;
  const completeness = span > 0 ? Math.min(1, n / span) : 0;
  const zeroVolumeShare = n ? c.filter((k) => !(k.v > 0)).length / n : 1;
  const lastT = c[n - 1]?.t ?? 0;
  const formingCandle = lastT + barSec > nowSec;
  const staleBars = Math.max(0, Math.floor((nowSec - (lastT + barSec)) / barSec));
  const sample = Math.min(1, n / 200);
  const issues: string[] = [];
  if (completeness < 0.6) issues.push(`${Math.round((1 - completeness) * 100)}% of bars had no trades`);
  if (zeroVolumeShare > 0.2) issues.push("many bars with no volume");
  if (staleBars > 3) issues.push(`no trades for ${staleBars} bars`);
  if (n < 120) issues.push(`short history, ${n} bars`);
  const score = clamp(0.4 * completeness + 0.2 * (1 - zeroVolumeShare) + 0.2 * sample + 0.2 * (staleBars > 3 ? 0.2 : 1), 0, 1);
  return { score: +score.toFixed(2), bars: n, completeness: +completeness.toFixed(2), zeroVolumeShare: +zeroVolumeShare.toFixed(2), staleBars, formingCandle, issues };
}

interface Ctx {
  c: Candle[];
  close: number[];
  high: number[];
  low: number[];
  vol: number[];
  e21: number[];
  e50: number[];
  e200: number[];
  rsi14: number[];
  rsi2: number[];
  macdLine: number[];
  adx: number[];
  atr: number[];
  bbU: number[];
  bbL: number[];
  bbMid: number[];
  kcU: number[];
  kcL: number[];
  stDir: number[];
  rvwap: number[];
  volZ: number[];
  tenkan: number[];
  kijun: number[];
  spanA: number[];
  spanB: number[];
}

interface Def {
  id: string;
  name: string;
  family: Family;
  idea: string;
  at: (x: Ctx, i: number) => 1 | -1 | 0;
}

const STRATEGIES: Def[] = [
  {
    id: "trend_pullback",
    name: "Trend pullback to the 21 EMA",
    family: "trend",
    idea: "buy dips into the 21 EMA while the trend is intact",
    at: (x, i) => {
      const k = x.c[i];
      if (!(x.adx[i] > 20)) return 0;
      if (x.e21[i] > x.e50[i] && k.l <= x.e21[i] * 1.003 && k.c > x.e21[i] && x.rsi14[i] > 40 && x.rsi14[i] < 65) return 1;
      if (x.e21[i] < x.e50[i] && k.h >= x.e21[i] * 0.997 && k.c < x.e21[i] && x.rsi14[i] < 60 && x.rsi14[i] > 35) return -1;
      return 0;
    },
  },
  {
    id: "donchian_breakout",
    name: "20 bar breakout on volume",
    family: "breakout",
    idea: "a close beyond the 20 bar range with volume well above normal",
    at: (x, i) => {
      if (i < 21 || !(x.volZ[i] > 1)) return 0;
      const hi = rollingMax(x.high, 20, i);
      const lo = rollingMin(x.low, 20, i);
      if (x.close[i] > hi) return 1;
      if (x.close[i] < lo) return -1;
      return 0;
    },
  },
  {
    id: "squeeze_release",
    name: "Volatility squeeze release",
    family: "breakout",
    idea: "Bollinger bands leave the Keltner channel after a squeeze, trade the direction of momentum",
    at: (x, i) => {
      if (i < 2) return 0;
      const wasOn = x.bbU[i - 1] < x.kcU[i - 1] && x.bbL[i - 1] > x.kcL[i - 1];
      const nowOff = !(x.bbU[i] < x.kcU[i] && x.bbL[i] > x.kcL[i]);
      if (!wasOn || !nowOff) return 0;
      const mom = x.close[i] - x.bbMid[i];
      return mom > 0 ? 1 : mom < 0 ? -1 : 0;
    },
  },
  {
    id: "rsi2_pullback",
    name: "Short term oversold in an uptrend",
    family: "reversion",
    idea: "2 period RSI under 10 while price holds above the long trend line",
    at: (x, i) => {
      const base = fin(x.e200[i]) ? x.e200[i] : x.e50[i];
      if (!fin(base)) return 0;
      if (x.close[i] > base && x.rsi2[i] < 10) return 1;
      if (x.close[i] < base && x.rsi2[i] > 90) return -1;
      return 0;
    },
  },
  {
    id: "vwap_reclaim",
    name: "VWAP reclaim",
    family: "trend",
    idea: "price takes back the volume weighted average price with rising volume",
    at: (x, i) => {
      if (i < 1 || !fin(x.rvwap[i]) || !(x.volZ[i] > 0.5)) return 0;
      if (x.close[i - 1] < x.rvwap[i - 1] && x.close[i] > x.rvwap[i]) return 1;
      if (x.close[i - 1] > x.rvwap[i - 1] && x.close[i] < x.rvwap[i]) return -1;
      return 0;
    },
  },
  {
    id: "liquidity_sweep",
    name: "Liquidity sweep reversal",
    family: "reversal",
    idea: "stops under a prior low get run, then price closes back inside the range",
    at: (x, i) => {
      if (i < 21) return 0;
      const k = x.c[i];
      const lo = rollingMin(x.low, 20, i);
      const hi = rollingMax(x.high, 20, i);
      const pos = (k.c - k.l) / (k.h - k.l || 1e-12);
      if (k.l < lo && k.c > lo && pos > 0.6) return 1;
      if (k.h > hi && k.c < hi && pos < 0.4) return -1;
      return 0;
    },
  },
  {
    id: "supertrend_flip",
    name: "Supertrend flip",
    family: "trend",
    idea: "the ATR trailing line flips side",
    at: (x, i) => (i < 1 ? 0 : x.stDir[i] > 0 && x.stDir[i - 1] < 0 ? 1 : x.stDir[i] < 0 && x.stDir[i - 1] > 0 ? -1 : 0),
  },
  {
    id: "macd_zero",
    name: "MACD zero line cross",
    family: "trend",
    idea: "MACD crosses zero while ADX confirms a real trend",
    at: (x, i) => {
      if (i < 1 || !(x.adx[i] > 18)) return 0;
      if (x.macdLine[i] > 0 && x.macdLine[i - 1] <= 0) return 1;
      if (x.macdLine[i] < 0 && x.macdLine[i - 1] >= 0) return -1;
      return 0;
    },
  },
  {
    id: "ichimoku_tk",
    name: "Ichimoku TK cross outside the cloud",
    family: "trend",
    idea: "conversion line crosses the base line with price clear of the cloud",
    at: (x, i) => {
      if (i < 1 || ![x.tenkan[i], x.kijun[i], x.spanA[i], x.spanB[i]].every(fin)) return 0;
      const top = Math.max(x.spanA[i], x.spanB[i]);
      const bot = Math.min(x.spanA[i], x.spanB[i]);
      if (x.tenkan[i] > x.kijun[i] && x.tenkan[i - 1] <= x.kijun[i - 1] && x.close[i] > top) return 1;
      if (x.tenkan[i] < x.kijun[i] && x.tenkan[i - 1] >= x.kijun[i - 1] && x.close[i] < bot) return -1;
      return 0;
    },
  },
  {
    id: "band_fade",
    name: "Bollinger fade in a range",
    family: "reversion",
    idea: "fade closes outside the bands when there is no trend",
    at: (x, i) => {
      if (!(x.adx[i] < 18)) return 0;
      if (x.close[i] < x.bbL[i]) return 1;
      if (x.close[i] > x.bbU[i]) return -1;
      return 0;
    },
  },
  {
    id: "golden_pocket",
    name: "Golden pocket bounce",
    family: "reversal",
    idea: "price retraces into the 61.8 to 65% zone of the last swing and holds",
    at: (x, i) => {
      if (i < 51) return 0;
      let hi = -Infinity, lo = Infinity, hiI = 0, loI = 0;
      for (let k = i - 50; k < i; k++) {
        if (x.c[k].h > hi) (hi = x.c[k].h), (hiI = k);
        if (x.c[k].l < lo) (lo = x.c[k].l), (loI = k);
      }
      const rng = hi - lo;
      if (!(rng > 0) || rng < 3 * x.atr[i]) return 0;
      const k = x.c[i];
      if (hiI > loI) {
        const l618 = hi - 0.618 * rng, l65 = hi - 0.65 * rng;
        if (k.l <= l618 && k.l >= l65 - 0.25 * x.atr[i] && k.c > l618) return 1;
      } else {
        const l618 = lo + 0.618 * rng, l65 = lo + 0.65 * rng;
        if (k.h >= l618 && k.h <= l65 + 0.25 * x.atr[i] && k.c < l618) return -1;
      }
      return 0;
    },
  },
  {
    id: "climax_reversal",
    name: "Volume climax reversal",
    family: "reversal",
    idea: "an extreme volume bar with a long rejection wick against the move",
    at: (x, i) => {
      if (!(x.volZ[i] > 3)) return 0;
      const k = x.c[i];
      const rng = k.h - k.l || 1e-12;
      const lowerWick = Math.min(k.o, k.c) - k.l;
      const upperWick = k.h - Math.max(k.o, k.c);
      if (lowerWick / rng > 0.55 && x.close[i] < x.e21[i]) return 1;
      if (upperWick / rng > 0.55 && x.close[i] > x.e21[i]) return -1;
      return 0;
    },
  },
];

const FIT: Record<Regime, Record<Family, number>> = {
  trending: { trend: 1, breakout: 0.8, reversion: 0.35, reversal: 0.5 },
  ranging: { trend: 0.35, breakout: 0.6, reversion: 1, reversal: 0.9 },
  "coiling": { trend: 0.7, breakout: 1, reversion: 0.5, reversal: 0.6 },
  choppy: { trend: 0.4, breakout: 0.5, reversion: 0.6, reversal: 0.6 },
};

/** Triple barrier backtest of one strategy over the closed part of the series. */
function backtest(def: Def, x: Ctx, lastClosed: number, horizon: number) {
  let wins = 0, n = 0, sumR = 0, held = 0;
  const TP = 1.5, SL = 1;
  for (let i = 60; i < lastClosed - 1; i++) {
    const d = def.at(x, i);
    if (!d) continue;
    const a = x.atr[i];
    if (!(a > 0)) continue;
    const entry = x.close[i];
    let outcome: number | null = null;
    let j = i + 1;
    for (; j <= Math.min(lastClosed, i + horizon); j++) {
      const k = x.c[j];
      const fav = d > 0 ? k.h - entry : entry - k.l;
      const adv = d > 0 ? entry - k.l : k.h - entry;
      // when both barriers sit inside one bar, assume the stop came first (conservative)
      if (adv >= SL * a) {
        outcome = -SL;
        break;
      }
      if (fav >= TP * a) {
        outcome = TP;
        break;
      }
    }
    if (j > lastClosed && outcome === null) break; // unresolved at the edge of the data: do not count
    if (outcome === null) {
      const exit = x.close[Math.min(lastClosed, i + horizon)];
      outcome = clamp(((exit - entry) * d) / (SL * a), -SL, TP);
    }
    n++;
    sumR += outcome;
    if (outcome > 0) wins++;
    held += j - i;
    i = j; // no overlapping trades
  }
  return { n, wins, expectancyR: n ? sumR / n : null, avgBarsHeld: n ? held / n : null };
}

function keltner(c: Candle[], close: number[], n = 20, mult = 1.5) {
  const mid = I.ema(close, n);
  const a = I.atr(c, n);
  return { upper: mid.map((m, i) => m + mult * a[i]), lower: mid.map((m, i) => m - mult * a[i]) };
}

function rollingVwap(c: Candle[], n: number) {
  const out = new Array<number>(c.length).fill(NaN);
  let pv = 0, v = 0;
  for (let i = 0; i < c.length; i++) {
    const tp = (c[i].h + c[i].l + c[i].c) / 3;
    pv += tp * c[i].v;
    v += c[i].v;
    if (i >= n) {
      const o = c[i - n];
      pv -= ((o.h + o.l + o.c) / 3) * o.v;
      v -= o.v;
    }
    if (i >= n - 1 && v > 0) out[i] = pv / v;
  }
  return out;
}

function volZSeries(vol: number[], n = 50) {
  const out = new Array<number>(vol.length).fill(NaN);
  for (let i = n; i < vol.length; i++) {
    let m = 0;
    for (let k = i - n; k < i; k++) m += vol[k];
    m /= n;
    let s = 0;
    for (let k = i - n; k < i; k++) s += (vol[k] - m) ** 2;
    const sd = Math.sqrt(s / n) || 1;
    out[i] = (vol[i] - m) / sd;
  }
  return out;
}

export function classifyRegime(adx: number, efficiency: number, hurst: number, bbWidthPctile: number, squeezeOn: boolean): { regime: Regime; why: string } {
  if (squeezeOn || bbWidthPctile < 15) return { regime: "coiling", why: `volatility is compressed (band width in the bottom ${Math.max(1, Math.round(bbWidthPctile))}% of its range), a move usually follows` };
  if (adx > 25 && efficiency > 0.3) return { regime: "trending", why: `ADX ${adx.toFixed(0)} and an efficient, directional price path` };
  if (adx < 20 && (hurst < 0.5 || efficiency < 0.25)) return { regime: "ranging", why: `ADX ${adx.toFixed(0)} and price keeps snapping back to its mean` };
  return { regime: "choppy", why: `mixed signals, ADX ${adx.toFixed(0)} with no clean direction` };
}

/**
 * Run the desk. `lastClosed` is the index of the last completed candle, so a half formed bar never
 * creates or erases a signal.
 */
export function runDesk(c: Candle[], lastClosed: number, opts: { horizon: number; quality: DataQuality; adx: number[]; atr: number[]; e21: number[]; e50: number[]; e200: number[]; rsi14: number[]; macdLine: number[]; bb: { upper: number[]; lower: number[]; mid?: number[] }; stDir: number[]; efficiency: number; hurst: number; bbWidthPctile: number; barsPerDay: number }): StrategyDesk {
  const close = c.map((k) => k.c);
  const vol = c.map((k) => k.v);
  const kc = keltner(c, close);
  const bbMid = opts.bb.mid ?? I.sma(close, 20);
  const conv = c.map((_, i) => midpoint(c, 9, i));
  const base = c.map((_, i) => midpoint(c, 26, i));
  const spanAraw = conv.map((v, i) => (v + base[i]) / 2);
  const spanBraw = c.map((_, i) => midpoint(c, 52, i));
  // the cloud is plotted 26 bars ahead, so the cloud under bar i was computed at i minus 26
  const shift = (x: number[]) => x.map((_, i) => (i >= 26 ? x[i - 26] : NaN));
  const x: Ctx = {
    c, close, vol, high: c.map((k) => k.h), low: c.map((k) => k.l),
    e21: opts.e21, e50: opts.e50, e200: opts.e200,
    rsi14: opts.rsi14, rsi2: I.rsi(close, 2), macdLine: opts.macdLine,
    adx: opts.adx, atr: opts.atr,
    bbU: opts.bb.upper, bbL: opts.bb.lower, bbMid,
    kcU: kc.upper, kcL: kc.lower,
    stDir: opts.stDir,
    rvwap: rollingVwap(c, Math.max(20, Math.min(288, opts.barsPerDay))),
    volZ: volZSeries(vol),
    tenkan: conv, kijun: base, spanA: shift(spanAraw), spanB: shift(spanBraw),
  };

  const L = lastClosed;
  const squeezeOn = x.bbU[L] < x.kcU[L] && x.bbL[L] > x.kcL[L];
  const { regime, why } = classifyRegime(opts.adx[L] ?? 0, opts.efficiency, opts.hurst, opts.bbWidthPctile, squeezeOn);

  const strategies: StrategyResult[] = STRATEGIES.map((def) => {
    let dir: 1 | -1 | 0 = 0, firedBarsAgo: number | null = null;
    for (let k = 0; k <= 1; k++) {
      const d = L - k >= 1 ? def.at(x, L - k) : 0;
      if (d) {
        dir = d;
        firedBarsAgo = k;
        break;
      }
    }
    const bt = backtest(def, x, L, opts.horizon);
    const winRate = bt.n ? bt.wins / bt.n : null;
    const wl = wilson(bt.wins, bt.n);
    const fit = FIT[regime][def.family];
    // breakeven win rate for a 1.5 : 1 barrier is 40%
    let weight = 0;
    let verdict: string;
    if (bt.n < 8) {
      verdict = bt.n ? `only ${bt.n} past setups here, too few to trust yet` : "has not appeared on this chart before";
      if (dir) weight = dir * 0.12 * fit; // a small, theory based nudge until it earns a record
    } else if ((bt.expectancyR ?? 0) > 0.05 && (wl ?? 0) > 0.36) {
      verdict = `has worked here: won ${bt.wins} of ${bt.n}, ${(bt.expectancyR ?? 0) >= 0 ? "+" : ""}${(bt.expectancyR ?? 0).toFixed(2)}R per trade`;
      if (dir) weight = dir * clamp((bt.expectancyR ?? 0) / 0.5, 0, 1) * clamp(bt.n / 30, 0.35, 1) * fit;
    } else if ((bt.expectancyR ?? 0) < -0.1) {
      verdict = `has failed here: won ${bt.wins} of ${bt.n}, ignored on this chart`;
    } else {
      verdict = `coin flip here: won ${bt.wins} of ${bt.n}`;
      if (dir) weight = dir * 0.05 * fit;
    }
    return { id: def.id, name: def.name, family: def.family, idea: def.idea, dir, firedBarsAgo, n: bt.n, wins: bt.wins, winRate: winRate === null ? null : +winRate.toFixed(3), wilsonLow: wl === null ? null : +wl.toFixed(3), expectancyR: bt.expectancyR === null ? null : +bt.expectancyR.toFixed(3), avgBarsHeld: bt.avgBarsHeld === null ? null : +bt.avgBarsHeld.toFixed(1), fit, weight: +weight.toFixed(3), verdict };
  });

  const active = strategies.filter((s) => s.dir !== 0).sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight));
  const raw = active.reduce((s, a) => s + a.weight, 0);
  const score = clamp(raw) * opts.quality.score;
  const proven = active.filter((a) => a.n >= 8 && Math.abs(a.weight) > 0.05).length;
  const disagree = active.some((a) => a.weight > 0.05) && active.some((a) => a.weight < -0.05);
  const conviction = clamp((proven ? 0.45 + 0.15 * Math.min(proven, 3) : active.length ? 0.2 : 0) * opts.quality.score * (disagree ? 0.5 : 1), 0, 1);

  // context levels for the current bar
  let fib: StrategyDesk["fib"] = null;
  {
    const w = Math.min(120, L);
    let hi = -Infinity, lo = Infinity, hiI = 0, loI = 0;
    for (let k = L - w; k <= L; k++) {
      if (c[k].h > hi) (hi = c[k].h), (hiI = k);
      if (c[k].l < lo) (lo = c[k].l), (loI = k);
    }
    const rng = hi - lo;
    if (rng > 0) {
      const up = hiI > loI;
      const lv = (f: number) => (up ? hi - f * rng : lo + f * rng);
      const p = close[c.length - 1];
      const gpA = lv(0.618), gpB = lv(0.65);
      fib = { swing: up ? "up" : "down", from: up ? lo : hi, to: up ? hi : lo, level382: lv(0.382), level500: lv(0.5), level618: gpA, level650: gpB, inGoldenPocket: p <= Math.max(gpA, gpB) && p >= Math.min(gpA, gpB) };
    }
  }
  let anchoredVwap: StrategyDesk["anchoredVwap"] = null;
  if (fib) {
    const w = Math.min(120, L);
    let idx = L - w;
    for (let k = L - w; k <= L; k++) if (fib.swing === "up" ? c[k].l === fib.from : c[k].h === fib.from) idx = k;
    const v = I.vwap(c, idx);
    const last = v[v.length - 1];
    if (fin(last)) anchoredVwap = { price: last, anchor: fib.swing === "up" ? "swing low" : "swing high", t: c[idx].t };
  }
  const iTop = Math.max(x.spanA[L], x.spanB[L]), iBot = Math.min(x.spanA[L], x.spanB[L]);
  const ichimoku = [x.tenkan[L], x.kijun[L], iTop, iBot].every(fin)
    ? { tenkan: x.tenkan[L], kijun: x.kijun[L], cloudTop: iTop, cloudBottom: iBot, position: (close[L] > iTop ? "above cloud" : close[L] < iBot ? "below cloud" : "inside cloud") as "above cloud" | "inside cloud" | "below cloud" }
    : null;
  const keltnerOut = fin(x.kcU[L]) ? { upper: x.kcU[L], lower: x.kcL[L], squeezeOn } : null;

  return { regime, regimeWhy: why, strategies, active, score: +score.toFixed(3), conviction: +conviction.toFixed(2), quality: opts.quality, fib, anchoredVwap, ichimoku, keltner: keltnerOut };
}
