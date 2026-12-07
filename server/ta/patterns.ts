import { type Candle, linreg } from "./indicators.ts";
import type { Pivot } from "./structure.ts";

export interface Pattern {
  name: string;
  dir: "bull" | "bear" | "neutral";
  t: number;
  i: number;
  confidence: number; // 0..1 geometric quality, not a prediction
  detail: string;
  level?: number;
  target?: number;
}

const body = (k: Candle) => Math.abs(k.c - k.o);
const range = (k: Candle) => k.h - k.l || 1e-12;
const upperWick = (k: Candle) => k.h - Math.max(k.o, k.c);
const lowerWick = (k: Candle) => Math.min(k.o, k.c) - k.l;
const bull = (k: Candle) => k.c > k.o;
const bear = (k: Candle) => k.c < k.o;

/** Candlestick patterns evaluated at bar i (context-aware: trend over prior 10 bars). */
export function candlesAt(c: Candle[], i: number): Pattern[] {
  const out: Pattern[] = [];
  if (i < 12) return out;
  const k = c[i], p = c[i - 1], pp = c[i - 2];
  const priorTrend = (c[i - 1].c - c[i - 11].c) / c[i - 11].c;
  const avgBody = c.slice(i - 10, i).reduce((s, x) => s + body(x), 0) / 10 || 1e-12;
  const push = (name: string, dir: Pattern["dir"], confidence: number, detail: string) => out.push({ name, dir, t: k.t, i, confidence: Math.max(0, Math.min(1, confidence)), detail });

  const meaningful = body(k) >= avgBody * 0.8;
  if (meaningful && bull(k) && bear(p) && k.c >= p.o && k.o <= p.c && body(k) > body(p) * 1.05)
    push("Bullish engulfing", "bull", 0.5 + Math.min(0.4, body(k) / avgBody / 5) + (priorTrend < 0 ? 0.1 : -0.1), `body ${(body(k) / avgBody).toFixed(1)}× avg after ${(priorTrend * 100).toFixed(1)}% move`);
  if (meaningful && bear(k) && bull(p) && k.o >= p.c && k.c <= p.o && body(k) > body(p) * 1.05)
    push("Bearish engulfing", "bear", 0.5 + Math.min(0.4, body(k) / avgBody / 5) + (priorTrend > 0 ? 0.1 : -0.1), `body ${(body(k) / avgBody).toFixed(1)}× avg after ${(priorTrend * 100).toFixed(1)}% move`);
  if (lowerWick(k) >= 2 * body(k) && upperWick(k) <= body(k) * 0.6 && lowerWick(k) / range(k) > 0.55)
    push(priorTrend < 0 ? "Hammer" : "Hanging man", priorTrend < 0 ? "bull" : "bear", 0.45 + Math.min(0.35, lowerWick(k) / range(k) - 0.55), `lower wick ${((lowerWick(k) / range(k)) * 100).toFixed(0)}% of range`);
  if (upperWick(k) >= 2 * body(k) && lowerWick(k) <= body(k) * 0.6 && upperWick(k) / range(k) > 0.55)
    push(priorTrend > 0 ? "Shooting star" : "Inverted hammer", priorTrend > 0 ? "bear" : "bull", 0.45 + Math.min(0.35, upperWick(k) / range(k) - 0.55), `upper wick ${((upperWick(k) / range(k)) * 100).toFixed(0)}% of range`);
  if (body(k) / range(k) < 0.1 && range(k) > avgBody * 0.8) push("Doji", "neutral", 0.4, "indecision: body < 10% of range");
  if (bear(pp) && body(pp) > avgBody && body(p) < avgBody * 0.5 && bull(k) && k.c > (pp.o + pp.c) / 2)
    push("Morning star", "bull", 0.65, "3-bar reversal: strong down, small, strong up past midpoint");
  if (bull(pp) && body(pp) > avgBody && body(p) < avgBody * 0.5 && bear(k) && k.c < (pp.o + pp.c) / 2)
    push("Evening star", "bear", 0.65, "3-bar reversal: strong up, small, strong down past midpoint");
  if ([pp, p, k].every(bull) && k.c > p.c && p.c > pp.c && [pp, p, k].every((x) => body(x) > avgBody * 0.8 && upperWick(x) < body(x) * 0.4))
    push("Three white soldiers", "bull", 0.6, "three consecutive strong closes higher");
  if ([pp, p, k].every(bear) && k.c < p.c && p.c < pp.c && [pp, p, k].every((x) => body(x) > avgBody * 0.8 && lowerWick(x) < body(x) * 0.4))
    push("Three black crows", "bear", 0.6, "three consecutive strong closes lower");
  if (k.h < p.h && k.l > p.l) push("Inside bar", "neutral", 0.35, "volatility contraction inside prior bar");
  return out;
}

/** Double top / bottom from swing pivots with neckline confirmation. */
export function doubles(c: Candle[], pv: Pivot[], atrNow: number): Pattern[] {
  const out: Pattern[] = [];
  const close = c.at(-1)!.c;
  const highs = pv.filter((p) => p.kind === "high").slice(-4);
  const lows = pv.filter((p) => p.kind === "low").slice(-4);
  for (let a = 0; a < highs.length - 1; a++) {
    const h1 = highs[a], h2 = highs[a + 1];
    if (h2.i - h1.i < 6) continue;
    if (Math.abs(h1.price - h2.price) > Math.max(atrNow * 0.8, h1.price * 0.015)) continue;
    const trough = Math.min(...c.slice(h1.i, h2.i + 1).map((k) => k.l));
    const depth = (Math.max(h1.price, h2.price) - trough) / trough;
    if (depth < 0.03) continue;
    const confirmed = close < trough;
    out.push({ name: confirmed ? "Double top (confirmed)" : "Double top (forming)", dir: "bear", t: h2.t, i: h2.i, confidence: confirmed ? 0.7 : 0.45, detail: `peaks ${h1.price.toPrecision(5)} / ${h2.price.toPrecision(5)}, neckline ${trough.toPrecision(5)}, depth ${(depth * 100).toFixed(1)}%`, level: trough, target: trough - (Math.max(h1.price, h2.price) - trough) });
  }
  for (let a = 0; a < lows.length - 1; a++) {
    const l1 = lows[a], l2 = lows[a + 1];
    if (l2.i - l1.i < 6) continue;
    if (Math.abs(l1.price - l2.price) > Math.max(atrNow * 0.8, l1.price * 0.015)) continue;
    const peak = Math.max(...c.slice(l1.i, l2.i + 1).map((k) => k.h));
    const depth = (peak - Math.min(l1.price, l2.price)) / Math.min(l1.price, l2.price);
    if (depth < 0.03) continue;
    const confirmed = close > peak;
    out.push({ name: confirmed ? "Double bottom (confirmed)" : "Double bottom (forming)", dir: "bull", t: l2.t, i: l2.i, confidence: confirmed ? 0.7 : 0.45, detail: `troughs ${l1.price.toPrecision(5)} / ${l2.price.toPrecision(5)}, neckline ${peak.toPrecision(5)}, height ${(depth * 100).toFixed(1)}%`, level: peak, target: peak + (peak - Math.min(l1.price, l2.price)) });
  }
  return out.slice(-2);
}

/** Triangles / wedges from regression of the last swing highs and lows. */
export function triangles(c: Candle[], pv: Pivot[]): Pattern[] {
  const highs = pv.filter((p) => p.kind === "high").slice(-4);
  const lows = pv.filter((p) => p.kind === "low").slice(-4);
  if (highs.length < 3 || lows.length < 3) return [];
  const hr = linreg(highs.map((p) => p.i), highs.map((p) => p.price));
  const lr = linreg(lows.map((p) => p.i), lows.map((p) => p.price));
  const n = c.length - 1;
  const price = c[n].c;
  const hs = (hr.slope * 20) / price, ls = (lr.slope * 20) / price; // % move per 20 bars
  const flat = 0.006;
  const upperNow = hr.slope * n + hr.intercept, lowerNow = lr.slope * n + lr.intercept;
  if (upperNow <= lowerNow) return [];
  const width = (upperNow - lowerNow) / price;
  const quality = Math.min(1, (hr.r2 + lr.r2) / 2);
  const t = c[n].t;
  const base = { t, i: n, confidence: 0.35 + quality * 0.4 };
  if (Math.abs(hs) < flat && ls > flat) return [{ ...base, name: "Ascending triangle", dir: "bull", detail: `flat resistance ≈ ${upperNow.toPrecision(5)}, rising lows, width ${(width * 100).toFixed(1)}%`, level: upperNow, target: upperNow + (upperNow - Math.min(...lows.map((l) => l.price))) }];
  if (hs < -flat && Math.abs(ls) < flat) return [{ ...base, name: "Descending triangle", dir: "bear", detail: `flat support ≈ ${lowerNow.toPrecision(5)}, falling highs, width ${(width * 100).toFixed(1)}%`, level: lowerNow, target: lowerNow - (Math.max(...highs.map((h) => h.price)) - lowerNow) }];
  if (hs < -flat && ls > flat) return [{ ...base, name: "Symmetrical triangle", dir: "neutral", detail: `converging ${upperNow.toPrecision(5)} / ${lowerNow.toPrecision(5)}, width ${(width * 100).toFixed(1)}%` }];
  if (hs > flat && ls > flat && ls > hs * 1.3) return [{ ...base, name: "Rising wedge", dir: "bear", detail: `lows rising faster than highs (${(ls * 100).toFixed(1)}% vs ${(hs * 100).toFixed(1)}% /20 bars)` }];
  if (hs < -flat && ls < -flat && hs < ls * 1.3) return [{ ...base, name: "Falling wedge", dir: "bull", detail: `highs falling faster than lows (${(hs * 100).toFixed(1)}% vs ${(ls * 100).toFixed(1)}% /20 bars)` }];
  return [];
}

/** Bull/bear flag: impulsive pole (≥ 4 ATR in ≤ 12 bars) followed by tight counter-drift consolidation. */
export function flags(c: Candle[], atr: number[]): Pattern[] {
  const n = c.length - 1;
  if (n < 40) return [];
  for (let consLen = 5; consLen <= 15; consLen++) {
    const cs = n - consLen;
    const cons = c.slice(cs + 1);
    const hi = Math.max(...cons.map((k) => k.h)), lo = Math.min(...cons.map((k) => k.l));
    for (let poleLen = 3; poleLen <= 12; poleLen++) {
      const ps = cs - poleLen;
      if (ps < 1) break;
      const a = atr[cs];
      if (!(a > 0)) continue;
      const move = c[cs].c - c[ps].c;
      if (Math.abs(move) < 4 * a) continue;
      const consRange = hi - lo;
      if (consRange > Math.abs(move) * 0.5) continue;
      const drift = linreg(cons.map((_, i) => i), cons.map((k) => k.c)).slope;
      if (move > 0 && drift <= a * 0.15)
        return [{ name: "Bull flag", dir: "bull", t: c[n].t, i: n, confidence: 0.55 + Math.min(0.3, (Math.abs(move) / a - 4) / 20), detail: `pole +${((move / c[ps].c) * 100).toFixed(1)}% in ${poleLen} bars, ${consLen}-bar flag ${((consRange / c[cs].c) * 100).toFixed(1)}% tall`, level: hi, target: hi + move }];
      if (move < 0 && drift >= -a * 0.15)
        return [{ name: "Bear flag", dir: "bear", t: c[n].t, i: n, confidence: 0.55 + Math.min(0.3, (Math.abs(move) / a - 4) / 20), detail: `pole ${((move / c[ps].c) * 100).toFixed(1)}% in ${poleLen} bars, ${consLen}-bar flag`, level: lo, target: lo + move }];
    }
  }
  return [];
}

/** Regular & hidden RSI divergences across the last two swing points of each kind. */
export function divergences(c: Candle[], pv: Pivot[], osc: number[], name = "RSI"): Pattern[] {
  const out: Pattern[] = [];
  const lows = pv.filter((p) => p.kind === "low" && !Number.isNaN(osc[p.i])).slice(-2);
  const highs = pv.filter((p) => p.kind === "high" && !Number.isNaN(osc[p.i])).slice(-2);
  const recentEnough = (p: Pivot) => c.length - 1 - p.i <= 12;
  if (lows.length === 2 && recentEnough(lows[1])) {
    const [a, b] = lows;
    if (b.price < a.price && osc[b.i] > osc[a.i] + 2) out.push({ name: `Bullish ${name} divergence`, dir: "bull", t: b.t, i: b.i, confidence: 0.55, detail: `price LL ${a.price.toPrecision(5)}→${b.price.toPrecision(5)}, ${name} HL ${osc[a.i].toFixed(1)}→${osc[b.i].toFixed(1)}` });
    if (b.price > a.price && osc[b.i] < osc[a.i] - 2) out.push({ name: `Hidden bullish ${name} divergence`, dir: "bull", t: b.t, i: b.i, confidence: 0.45, detail: `price HL, ${name} LL ${osc[a.i].toFixed(1)}→${osc[b.i].toFixed(1)} (trend continuation)` });
  }
  if (highs.length === 2 && recentEnough(highs[1])) {
    const [a, b] = highs;
    if (b.price > a.price && osc[b.i] < osc[a.i] - 2) out.push({ name: `Bearish ${name} divergence`, dir: "bear", t: b.t, i: b.i, confidence: 0.55, detail: `price HH ${a.price.toPrecision(5)}→${b.price.toPrecision(5)}, ${name} LH ${osc[a.i].toFixed(1)}→${osc[b.i].toFixed(1)}` });
    if (b.price < a.price && osc[b.i] > osc[a.i] + 2) out.push({ name: `Hidden bearish ${name} divergence`, dir: "bear", t: b.t, i: b.i, confidence: 0.45, detail: `price LH, ${name} HH (trend continuation)` });
  }
  return out;
}

/** Breakout / breakdown of the N-bar range with volume confirmation. */
export function breakouts(c: Candle[], vz: number, n = 20): Pattern[] {
  const i = c.length - 1;
  if (i < n + 1) return [];
  const w = c.slice(i - n, i);
  const hi = Math.max(...w.map((k) => k.h)), lo = Math.min(...w.map((k) => k.l));
  const k = c[i];
  if (k.c > hi) return [{ name: vz > 1.5 ? "Range breakout (volume-confirmed)" : "Range breakout (low volume)", dir: "bull", t: k.t, i, confidence: vz > 1.5 ? 0.65 : 0.4, detail: `close above ${n}-bar high ${hi.toPrecision(5)}, volume z ${vz.toFixed(1)}`, level: hi }];
  if (k.c < lo) return [{ name: vz > 1.5 ? "Range breakdown (volume-confirmed)" : "Range breakdown (low volume)", dir: "bear", t: k.t, i, confidence: vz > 1.5 ? 0.65 : 0.4, detail: `close below ${n}-bar low ${lo.toPrecision(5)}, volume z ${vz.toFixed(1)}`, level: lo }];
  return [];
}
