import * as I from "./indicators.ts";
import type { Candle } from "./indicators.ts";
import { pivots, marketStructure, srZones, trendlines, volumeProfile, fairValueGaps, liquiditySweeps, type Zone, type Trendline, type FVG } from "./structure.ts";
import { candlesAt, doubles, triangles, flags, divergences, breakouts, type Pattern } from "./patterns.ts";
import { runDesk, assessQuality, type StrategyDesk, type DataQuality } from "./strategies.ts";

export const TIMEFRAMES = {
  "1m": { timeframe: "minute", aggregate: 1, barSec: 60 },
  "5m": { timeframe: "minute", aggregate: 5, barSec: 300 },
  "15m": { timeframe: "minute", aggregate: 15, barSec: 900 },
  "1h": { timeframe: "hour", aggregate: 1, barSec: 3600 },
  "4h": { timeframe: "hour", aggregate: 4, barSec: 14400 },
  "1d": { timeframe: "day", aggregate: 1, barSec: 86400 },
} as const;
export type TF = keyof typeof TIMEFRAMES;

export interface EmpiricalEdge { condition: string; dir: "bull" | "bear"; n: number; hitRate: number | null; avgFwdPct: number | null; medianFwdPct: number | null; horizonBars: number; verdict: string }

export interface ChartReading {
  tf: TF;
  bars: number;
  firstT: number;
  lastT: number;
  close: number;
  changePct: number;
  indicators: {
    ema9: number; ema21: number; ema50: number; ema200: number; rsi: number; macd: number; macdSignal: number; macdHist: number;
    bbUpper: number; bbLower: number; bbWidthPct: number; bbPctB: number; atr: number; atrPct: number; adx: number; pdi: number; ndi: number;
    stochK: number; stochD: number; mfi: number; cmf: number; vwap: number; supertrend: number; supertrendDir: number; obvSlope: number;
  };
  trend: { direction: "up" | "down" | "sideways"; strength: number; emaStack: string; efficiency: number; hurst: number };
  volatility: { regime: "compressed" | "normal" | "expanded"; atrPctile: number; bbWidthPctile: number; squeeze: boolean; realizedVolAnn: number };
  volume: { z: number; lastUsd: number; avgUsd: number; trend: "rising" | "falling" | "flat" };
  structure: ReturnType<typeof marketStructure>;
  levels: { supports: Zone[]; resistances: Zone[]; poc: number | null; vah: number | null; val: number | null };
  trendlines: Trendline[];
  patterns: Pattern[];
  fvgs: FVG[];
  sweeps: { dir: "bull" | "bear"; level: number; t: number }[];
  edges: EmpiricalEdge[];
  components: Record<"trend" | "momentum" | "volume" | "structure" | "patterns" | "strategies", number>;
  /** playbook of named strategies, each validated on this chart's own history */
  desk: StrategyDesk;
  quality: DataQuality;
  /** 0..1: how much this single read can be trusted (data quality, proven setups, agreement) */
  confidence: number;
  score: number; // -1..1
  bias: "bullish" | "bearish" | "neutral";
  notes: string[];
  series: { ema21: (number | null)[]; ema50: (number | null)[]; bbU: (number | null)[]; bbL: (number | null)[]; vwap: (number | null)[]; supertrend: (number | null)[]; rsi: (number | null)[]; macdHist: (number | null)[] };
}

const clamp = (x: number, a = -1, b = 1) => Math.max(a, Math.min(b, Number.isFinite(x) ? x : 0));
const r = (x: number, d = 2) => (Number.isFinite(x) ? +x.toFixed(d) : NaN);
const pp = (x: number) => (Number.isFinite(x) ? (x >= 1 ? x.toFixed(4) : x.toPrecision(4)) : "n/a");

/** Self-backtest: how did this exact condition perform on THIS series historically? */
function empiricalEdges(c: Candle[], rsi: number[], hist: number[], e9: number[], e21: number[], vol: number[], active: string[], horizon: number): EmpiricalEdge[] {
  const n = c.length;
  const conds: Record<string, { dir: "bull" | "bear"; at: (i: number) => boolean }> = {
    "RSI crosses below 30": { dir: "bull", at: (i) => rsi[i] < 30 && rsi[i - 1] >= 30 },
    "RSI crosses above 70": { dir: "bear", at: (i) => rsi[i] > 70 && rsi[i - 1] <= 70 },
    "MACD bullish cross": { dir: "bull", at: (i) => hist[i] > 0 && hist[i - 1] <= 0 },
    "MACD bearish cross": { dir: "bear", at: (i) => hist[i] < 0 && hist[i - 1] >= 0 },
    "EMA9/21 golden cross": { dir: "bull", at: (i) => e9[i] > e21[i] && e9[i - 1] <= e21[i - 1] },
    "EMA9/21 death cross": { dir: "bear", at: (i) => e9[i] < e21[i] && e9[i - 1] >= e21[i - 1] },
    "20-bar breakout on volume": {
      dir: "bull",
      at: (i) => {
        if (i < 51) return false;
        const hi = Math.max(...c.slice(i - 20, i).map((k) => k.h));
        const w = vol.slice(i - 50, i);
        const m = w.reduce((a, b) => a + b, 0) / 50;
        const sd = Math.sqrt(w.reduce((a, b) => a + (b - m) ** 2, 0) / 50) || 1;
        return c[i].c > hi && (vol[i] - m) / sd > 1.5;
      },
    },
  };
  const out: EmpiricalEdge[] = [];
  const names = new Set(active);
  for (const name of names) {
    let def = conds[name];
    if (!def) {
      // candlestick pattern name → evaluate detector historically
      const probe = candlesAt(c, n - 1).find((p) => p.name === name);
      if (!probe || probe.dir === "neutral") continue;
      def = { dir: probe.dir, at: (i) => candlesAt(c, i).some((p) => p.name === name) };
    }
    const fwd: number[] = [];
    for (let i = 30; i < n - horizon - 1; i++) {
      if (!def.at(i)) continue;
      fwd.push(((c[i + horizon].c - c[i].c) / c[i].c) * 100);
    }
    const hits = fwd.filter((x) => (def.dir === "bull" ? x > 0 : x < 0)).length;
    const sorted = [...fwd].sort((a, b) => a - b);
    const enough = fwd.length >= 6;
    out.push({
      condition: name,
      dir: def.dir,
      n: fwd.length,
      hitRate: fwd.length ? hits / fwd.length : null,
      avgFwdPct: fwd.length ? fwd.reduce((a, b) => a + b, 0) / fwd.length : null,
      medianFwdPct: fwd.length ? sorted[Math.floor(sorted.length / 2)] : null,
      horizonBars: horizon,
      verdict: !enough ? `insufficient sample (n=${fwd.length})` : hits / fwd.length >= 0.6 ? "historically reliable on this chart" : hits / fwd.length <= 0.4 ? "historically unreliable on this chart (fade)" : "coin-flip on this chart",
    });
  }
  return out;
}

/**
 * `minBars` defaults to 60. Brand new tokens can be read from fewer bars (an early read): long window
 * indicators that are not warmed up yet count as neutral and the thin sample lowers data quality.
 */
export function readChart(raw: Candle[], tf: TF, nowSec = Date.now() / 1000, minBars = 60): ChartReading | null {
  // clean: valid prices only, sorted, one candle per timestamp (feeds can repeat the live bar)
  const dedup = new Map<number, Candle>();
  for (const k of raw) if ([k.o, k.h, k.l, k.c].every((v) => Number.isFinite(v) && v > 0) && k.h >= k.l) dedup.set(k.t, k);
  const c = [...dedup.values()].sort((a, b) => a.t - b.t);
  if (c.length < Math.max(20, minBars)) return null;
  // indicators that need more history than an early read has come back NaN: treat them as neutral
  const f = (x: number) => (Number.isFinite(x) ? x : 0);
  const close = c.map((k) => k.c);
  const vol = c.map((k) => k.v);
  const { barSec } = TIMEFRAMES[tf];
  const e9 = I.ema(close, 9), e21 = I.ema(close, 21), e50 = I.ema(close, 50), e200 = I.ema(close, 200);
  const rsi = I.rsi(close, 14);
  const m = I.macd(close);
  const bb = I.bollinger(close, 20, 2);
  const atr = I.atr(c, 14);
  const dmi = I.adx(c, 14);
  const st = I.stochRsi(close);
  const mf = I.mfi(c, 14);
  const cm = I.cmf(c, 20);
  // VWAP anchored one day back (or to the start of the series for daily bars)
  const vw = I.vwap(c, tf === "1d" ? 0 : Math.max(0, c.length - Math.round(86400 / barSec)));
  const sup = I.supertrend(c, 10, 3);
  const ob = I.obv(c);
  const obvSlope = I.linreg(ob.slice(-20).map((_, i) => i), ob.slice(-20)).slope;
  const L = I.last;
  const price = L(close);
  const atrNow = L(atr);
  const atrPctSeries = atr.map((a, i) => (a / close[i]) * 100);

  const pv = pivots(c, tf === "1d" ? 2 : 3, tf === "1d" ? 2 : 3);
  const structure = marketStructure(c, pv);
  const zones = srZones(c, pv, atrNow);
  const tls = trendlines(c, pv, atrNow);
  const vp = volumeProfile(c.slice(-300));
  const fvgs = fairValueGaps(c);
  const sweeps = liquiditySweeps(c, pv);
  const vz = I.zscoreLast(vol, 50);

  const closedIdx = assessQuality(c, barSec, nowSec).formingCandle ? c.length - 2 : c.length - 1;
  const rawPatterns: Pattern[] = [
    ...candlesAt(c, closedIdx),
    ...candlesAt(c, closedIdx - 1).map((p) => ({ ...p, confidence: p.confidence * 0.7 })),
    ...doubles(c, pv, atrNow),
    ...triangles(c, pv),
    ...flags(c, atr),
    ...divergences(c, pv, rsi, "RSI"),
    ...breakouts(c, vz),
  ];
  // de-duplicate by name, keeping the most recent occurrence
  const byName = new Map<string, Pattern>();
  for (const p of rawPatterns) if (!byName.has(p.name) || byName.get(p.name)!.i < p.i) byName.set(p.name, p);
  const patterns = [...byName.values()];

  // active conditions → self-backtest
  const i = c.length - 1;
  // signals only come from completed candles; the forming one would repaint as it trades
  const quality = assessQuality(c, barSec, nowSec);
  const ci = quality.formingCandle ? i - 1 : i;
  const active: string[] = [];
  if (rsi[ci] < 30 && rsi[ci - 1] >= 30) active.push("RSI crosses below 30");
  if (rsi[ci] > 70 && rsi[ci - 1] <= 70) active.push("RSI crosses above 70");
  if (m.hist[ci] > 0 && m.hist[ci - 1] <= 0) active.push("MACD bullish cross");
  if (m.hist[ci] < 0 && m.hist[ci - 1] >= 0) active.push("MACD bearish cross");
  if (e9[ci] > e21[ci] && e9[ci - 1] <= e21[ci - 1]) active.push("EMA9/21 golden cross");
  if (e9[ci] < e21[ci] && e9[ci - 1] >= e21[ci - 1]) active.push("EMA9/21 death cross");
  if (patterns.some((p) => p.name === "Range breakout (volume-confirmed)")) active.push("20-bar breakout on volume");
  for (const p of candlesAt(c, ci)) if (p.dir !== "neutral") active.push(p.name);
  const horizon = tf === "1m" ? 30 : tf === "5m" ? 12 : tf === "15m" ? 8 : tf === "1h" ? 6 : tf === "4h" ? 6 : 5;
  const edges = empiricalEdges(c, rsi, m.hist, e9, e21, vol, active, horizon);

  // ── components ──
  const stack = price > L(e21) && L(e21) > L(e50) ? (Number.isFinite(L(e200)) && L(e50) > L(e200) ? "full bull stack (P>21>50>200)" : "bull stack (P>21>50)") : price < L(e21) && L(e21) < L(e50) ? (Number.isFinite(L(e200)) && L(e50) < L(e200) ? "full bear stack (P<21<50<200)" : "bear stack (P<21<50)") : "mixed";
  // early read: before the 50 EMA exists, use the short stack (price, 9 and 21 EMA)
  const early = !Number.isFinite(L(e50));
  const shortStack = early && Number.isFinite(L(e21)) ? (price > L(e9) && L(e9) > L(e21) ? 0.6 : price < L(e9) && L(e9) < L(e21) ? -0.6 : 0) : 0;
  const stackScore = early ? shortStack : stack.startsWith("full bull") ? 1 : stack.startsWith("bull") ? 0.7 : stack.startsWith("full bear") ? -1 : stack.startsWith("bear") ? -0.7 : 0;
  const adxNow = L(dmi.adx);
  const diSign = f(Math.sign(L(dmi.pdi) - L(dmi.ndi)));
  const trendScore = clamp(stackScore * 0.5 + f(L(sup.dir)) * 0.25 + diSign * clamp((f(adxNow) - 15) / 25, 0, 1) * 0.25);
  const rsiN = Number.isFinite(L(rsi)) ? clamp((L(rsi) - 50) / 25) : 0;
  const histSlope = f(L(m.hist) - I.prev(m.hist, 3));
  const momScore = clamp(rsiN * 0.45 + f(Math.sign(L(m.hist))) * 0.3 + Math.sign(histSlope) * 0.15 + (Number.isFinite(L(st.k)) ? clamp((L(st.k) - 50) / 50) : 0) * 0.1);
  const lastDir = Math.sign(c[ci].c - c[ci].o);
  const volScore = clamp(f(Math.sign(obvSlope)) * 0.35 + clamp(f(L(cm)) * 3) * 0.35 + (Number.isFinite(vz) ? clamp(vz / 3) * f(lastDir) * 0.3 : 0));
  const structScore = clamp((structure.bias === "bullish" ? 0.6 : structure.bias === "bearish" ? -0.6 : 0) + (structure.bos ? (structure.bos.dir === "up" ? 0.3 : -0.3) : 0) + (structure.choch ? (structure.choch.dir === "up" ? 0.4 : -0.4) : 0));
  const patScore = clamp(patterns.reduce((s, p) => s + (p.dir === "bull" ? 1 : p.dir === "bear" ? -1 : 0) * p.confidence * 0.5, 0));
  // mean-reversion caution at extremes
  const extremeAdj = L(rsi) > 82 ? -0.15 : L(rsi) < 18 ? 0.15 : 0;

  const atrPctile = I.percentileRank(atrPctSeries, 300);
  const bbwPctile = I.percentileRank(bb.width, 300);
  const squeeze = bbwPctile < 15;
  const vRegime = atrPctile > 75 ? "expanded" : atrPctile < 25 ? "compressed" : "normal";
  const eff = I.efficiencyRatio(close, 20);
  const hu = I.hurst(close);

  // strategy desk: named setups, each with a track record on this very chart
  const desk = runDesk(c, ci, { horizon, quality, adx: dmi.adx, atr, e21, e50, e200, rsi14: rsi, macdLine: m.line, bb: { upper: bb.upper, lower: bb.lower }, stDir: sup.dir, efficiency: eff, hurst: hu, bbWidthPctile: bbwPctile, barsPerDay: Math.round(86400 / barSec) });
  const base = clamp(trendScore * 0.3 + momScore * 0.2 + volScore * 0.15 + structScore * 0.2 + patScore * 0.15 + extremeAdj);
  // proven strategies earn up to 40% of the read; with nothing proven they barely move it
  const wDesk = desk.active.length ? 0.15 + 0.25 * desk.conviction : 0;
  const blended = base * (1 - wDesk) + desk.score * wDesk;
  // thin or stale data shrinks the call toward neutral instead of faking certainty
  const score = r(clamp(blended * (0.6 + 0.4 * quality.score)), 3);
  const components = { trend: r(trendScore), momentum: r(momScore), volume: r(volScore), structure: r(structScore), patterns: r(patScore), strategies: r(desk.score) };
  const bias = score > 0.15 ? "bullish" : score < -0.15 ? "bearish" : "neutral";
  const parts = [trendScore, momScore, volScore, structScore, patScore].filter((v) => Math.abs(v) > 0.1);
  const agreeShare = parts.length ? parts.filter((v) => Math.sign(v) === Math.sign(score || base)).length / parts.length : 0.5;
  const confidence = r(clamp(quality.score * (0.35 + 0.35 * agreeShare + 0.3 * Math.max(desk.conviction, Math.min(1, Math.abs(score) * 1.5))), 0, 1));
  const volAvg = vol.slice(-51, -1).reduce((a, b) => a + b, 0) / 50;
  const volTrend = I.linreg(vol.slice(-20).map((_, k) => k), vol.slice(-20)).slope;

  const notes: string[] = [];
  notes.push(`${tf}: ${stack}; ADX ${r(adxNow, 1)} (${adxNow > 25 ? "trending" : adxNow < 18 ? "ranging" : "weak trend"}), +DI ${r(L(dmi.pdi), 1)} / −DI ${r(L(dmi.ndi), 1)}.`);
  notes.push(`RSI(14) ${r(L(rsi), 1)}, MACD hist ${L(m.hist) > 0 ? "positive" : "negative"} and ${histSlope > 0 ? "rising" : "falling"}, StochRSI K ${r(L(st.k), 0)}.`);
  notes.push(`ATR ${r(atrPctSeries[i], 2)}% of price (${r(atrPctile, 0)}th pct → ${vRegime}); BB width ${r(L(bb.width), 2)}%${squeeze ? ", squeeze" : ""}.`);
  if (Number.isFinite(vz)) notes.push(`Last-bar volume z-score ${r(vz, 2)} vs 50-bar mean; CMF ${r(L(cm), 3)}, OBV slope ${obvSlope > 0 ? "up" : "down"}.`);
  notes.push(`Structure ${structure.bias}${structure.sequence.length ? ` (${structure.sequence.join("→")})` : ""}${structure.bos ? `, BOS ${structure.bos.dir} @ ${pp(structure.bos.level)}` : ""}${structure.choch ? `, CHoCH ${structure.choch.dir} @ ${pp(structure.choch.level)}` : ""}.`);
  if (zones.supports[0]) notes.push(`Nearest support ${pp(zones.supports[0].price)} (${zones.supports[0].touches} touches, ${r(((price - zones.supports[0].price) / price) * 100, 2)}% below).`);
  if (zones.resistances[0]) notes.push(`Nearest resistance ${pp(zones.resistances[0].price)} (${zones.resistances[0].touches} touches, ${r(((zones.resistances[0].price - price) / price) * 100, 2)}% above).`);
  if (vp) notes.push(`Volume POC ${pp(vp.poc)}, value area ${pp(vp.val)}-${pp(vp.vah)}; price is ${price > vp.vah ? "above value" : price < vp.val ? "below value" : "inside value"}.`);
  for (const p of patterns.slice(0, 4)) notes.push(`${p.name}: ${p.detail}.`);
  notes.push(`Market type: ${desk.regime}, ${desk.regimeWhy}.`);
  for (const s of desk.active.slice(0, 3)) notes.push(`${s.name} is ${s.dir > 0 ? "pointing up" : "pointing down"}${s.firedBarsAgo ? " (one bar ago)" : ""}: ${s.verdict}.`);
  if (desk.fib?.inGoldenPocket) notes.push(`Price sits in the golden pocket of the last ${desk.fib.swing} swing (${pp(desk.fib.level618)} to ${pp(desk.fib.level650)}).`);
  if (desk.ichimoku) notes.push(`Ichimoku: price ${desk.ichimoku.position}.`);
  if (quality.issues.length) notes.push(`Data caution: ${quality.issues.join(", ")}.`);
  for (const e of edges) if (e.n > 0) notes.push(`Self-backtest "${e.condition}": n=${e.n}, hit ${(100 * (e.hitRate ?? 0)).toFixed(0)}%, avg ${r(e.avgFwdPct ?? NaN, 2)}% over ${e.horizonBars} bars, ${e.verdict}.`);

  const toS = (x: number[]) => x.map((v) => (Number.isFinite(v) ? v : null));
  return {
    tf,
    bars: c.length,
    firstT: c[0].t,
    lastT: c[i].t,
    close: price,
    changePct: r(((price - c[0].c) / c[0].c) * 100),
    indicators: {
      ema9: L(e9), ema21: L(e21), ema50: L(e50), ema200: L(e200), rsi: r(L(rsi)), macd: L(m.line), macdSignal: L(m.signal), macdHist: L(m.hist),
      bbUpper: L(bb.upper), bbLower: L(bb.lower), bbWidthPct: r(L(bb.width)), bbPctB: r(L(bb.pctB)), atr: atrNow, atrPct: r(atrPctSeries[i], 3),
      adx: r(adxNow), pdi: r(L(dmi.pdi)), ndi: r(L(dmi.ndi)), stochK: r(L(st.k)), stochD: r(L(st.d)), mfi: r(L(mf)), cmf: r(L(cm), 3), vwap: L(vw),
      supertrend: L(sup.line), supertrendDir: L(sup.dir), obvSlope,
    },
    trend: { direction: trendScore > 0.25 ? "up" : trendScore < -0.25 ? "down" : "sideways", strength: r(Math.abs(trendScore)), emaStack: stack, efficiency: r(eff), hurst: r(hu) },
    volatility: { regime: vRegime, atrPctile: r(atrPctile, 0), bbWidthPctile: r(bbwPctile, 0), squeeze, realizedVolAnn: r(I.realizedVol(close, barSec), 1) },
    volume: { z: r(vz), lastUsd: vol[i], avgUsd: volAvg, trend: volTrend > volAvg * 0.01 ? "rising" : volTrend < -volAvg * 0.01 ? "falling" : "flat" },
    structure,
    levels: { supports: zones.supports, resistances: zones.resistances, poc: vp?.poc ?? null, vah: vp?.vah ?? null, val: vp?.val ?? null },
    trendlines: tls,
    patterns,
    fvgs,
    sweeps,
    edges,
    components,
    desk,
    quality,
    confidence,
    score,
    bias,
    notes,
    series: { ema21: toS(e21), ema50: toS(e50), bbU: toS(bb.upper), bbL: toS(bb.lower), vwap: toS(vw), supertrend: toS(sup.line), rsi: toS(rsi), macdHist: toS(m.hist) },
  };
}

const TF_WEIGHT: Record<TF, number> = { "1m": 0.05, "5m": 0.15, "15m": 0.25, "1h": 0.3, "4h": 0.2, "1d": 0.15 };

const TF_ORDER: TF[] = ["1m", "5m", "15m", "1h", "4h", "1d"];

/**
 * Multi timeframe confluence. Each timeframe counts by its base weight times its own data quality,
 * and a lower timeframe that fights a clear higher timeframe trend is halved: no knife catching.
 */
export function confluence(readings: ChartReading[]) {
  const sorted = [...readings].sort((a, b) => TF_ORDER.indexOf(b.tf) - TF_ORDER.indexOf(a.tf));
  const htf = sorted.find((x) => (x.tf === "4h" || x.tf === "1d") && Math.abs(x.score) > 0.2 && (x.quality?.score ?? 1) >= 0.5) ?? null;
  let s = 0, w = 0;
  const against: TF[] = [];
  for (const rd of readings) {
    let wt = TF_WEIGHT[rd.tf] * (0.4 + 0.6 * (rd.quality?.score ?? 1));
    if (htf && rd.tf !== htf.tf && TF_ORDER.indexOf(rd.tf) < TF_ORDER.indexOf(htf.tf) && Math.sign(rd.score) !== Math.sign(htf.score) && Math.abs(rd.score) > 0.1) {
      wt *= 0.5;
      against.push(rd.tf);
    }
    s += rd.score * wt;
    w += wt;
  }
  const score = w ? s / w : 0;
  const agree = readings.filter((x) => Math.sign(x.score) === Math.sign(score) && Math.abs(x.score) > 0.1).length;
  return {
    score: r(score, 3),
    agreement: readings.length ? r(agree / readings.length) : 0,
    bias: (score > 0.12 ? "bullish" : score < -0.12 ? "bearish" : "neutral") as "bullish" | "bearish" | "neutral",
    higherTimeframe: htf ? { tf: htf.tf, bias: htf.bias } : null,
    fightingHigherTimeframe: against,
  };
}

export interface TradePlan {
  side: "long" | "none";
  entry: number;
  entryZone: [number, number];
  stop: number;
  stopBasis: string;
  targets: { price: number; basis: string; r: number }[];
  riskPct: number;
  rr: number | null;
  invalidation: string;
}

/** Structure-aware long plan (spot only). Stops at structure or ATR, targets at resistance / measured moves. */
export function tradePlan(rd: ChartReading): TradePlan {
  const p = rd.close, a = rd.indicators.atr;
  const sup = rd.levels.supports[0];
  let stop = p - 1.8 * a, stopBasis = "1.8× ATR";
  if (sup && p - (sup.lo - 0.3 * a) <= 3 * a && sup.lo - 0.3 * a < p) {
    stop = sup.lo - 0.3 * a;
    stopBasis = `below support ${pp(sup.price)} (−0.3 ATR)`;
  }
  const risk = p - stop;
  const targets: TradePlan["targets"] = [];
  for (const z of rd.levels.resistances.slice(0, 2)) if (z.price > p + 0.5 * risk) targets.push({ price: z.price, basis: `resistance (${z.touches} touches)`, r: r((z.price - p) / risk) });
  const mm = rd.patterns.find((x) => x.dir === "bull" && x.target && x.target > p);
  if (mm?.target) targets.push({ price: mm.target, basis: `${mm.name} measured move`, r: r((mm.target - p) / risk) });
  if (targets.length < 2) targets.push({ price: p + 2 * risk, basis: "2R", r: 2 });
  if (targets.length < 3) targets.push({ price: p + 3 * risk, basis: "3R", r: 3 });
  targets.sort((x, y) => x.price - y.price);
  return {
    side: rd.bias === "bearish" ? "none" : "long",
    entry: p,
    entryZone: [Math.max(sup?.hi ?? p - 0.5 * a, p - 0.5 * a), p],
    stop,
    stopBasis,
    targets: targets.slice(0, 3),
    riskPct: r((risk / p) * 100),
    rr: targets[0] ? targets[0].r : null,
    invalidation: `${rd.tf} close below ${pp(stop)}`,
  };
}

export function toCandles(ohlcvList: number[][]): Candle[] {
  return ohlcvList.map((row) => ({ t: row[0], o: +row[1], h: +row[2], l: +row[3], c: +row[4], v: +row[5] })).sort((a, b) => a.t - b.t);
}
