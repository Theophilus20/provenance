/** Deterministic, dependency-free technical indicators. All series are aligned to the input (NaN until warm). */

export interface Candle { t: number; o: number; h: number; l: number; c: number; v: number }

const NaNs = (n: number) => new Array<number>(n).fill(NaN);

export function sma(x: number[], n: number): number[] {
  const out = NaNs(x.length);
  let s = 0;
  for (let i = 0; i < x.length; i++) {
    s += x[i];
    if (i >= n) s -= x[i - n];
    if (i >= n - 1) out[i] = s / n;
  }
  return out;
}

export function ema(x: number[], n: number): number[] {
  const out = NaNs(x.length);
  if (x.length < n) return out;
  const k = 2 / (n + 1);
  let prev = 0;
  for (let i = 0; i < n; i++) prev += x[i];
  prev /= n;
  out[n - 1] = prev;
  for (let i = n; i < x.length; i++) {
    prev = x[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** Wilder's smoothing (RMA) */
export function rma(x: number[], n: number): number[] {
  const out = NaNs(x.length);
  if (x.length < n) return out;
  let prev = 0;
  for (let i = 0; i < n; i++) prev += x[i];
  prev /= n;
  out[n - 1] = prev;
  for (let i = n; i < x.length; i++) {
    prev = (prev * (n - 1) + x[i]) / n;
    out[i] = prev;
  }
  return out;
}

export function stdev(x: number[], n: number): number[] {
  const out = NaNs(x.length);
  for (let i = n - 1; i < x.length; i++) {
    let m = 0;
    for (let j = i - n + 1; j <= i; j++) m += x[j];
    m /= n;
    let v = 0;
    for (let j = i - n + 1; j <= i; j++) v += (x[j] - m) ** 2;
    out[i] = Math.sqrt(v / n);
  }
  return out;
}

export function rsi(close: number[], n = 14): number[] {
  const up = [0], dn = [0];
  for (let i = 1; i < close.length; i++) {
    const d = close[i] - close[i - 1];
    up.push(Math.max(d, 0));
    dn.push(Math.max(-d, 0));
  }
  const au = rma(up.slice(1), n), ad = rma(dn.slice(1), n);
  const out = NaNs(close.length);
  for (let i = 0; i < au.length; i++) {
    if (Number.isNaN(au[i])) continue;
    out[i + 1] = ad[i] === 0 ? 100 : 100 - 100 / (1 + au[i] / ad[i]);
  }
  return out;
}

export function macd(close: number[], fast = 12, slow = 26, signal = 9) {
  const ef = ema(close, fast), es = ema(close, slow);
  const line = close.map((_, i) => ef[i] - es[i]);
  const firstValid = line.findIndex((v) => !Number.isNaN(v));
  const sig = NaNs(close.length);
  if (firstValid >= 0) {
    const s = ema(line.slice(firstValid), signal);
    for (let i = 0; i < s.length; i++) sig[i + firstValid] = s[i];
  }
  const hist = line.map((v, i) => v - sig[i]);
  return { line, signal: sig, hist };
}

export function bollinger(close: number[], n = 20, k = 2) {
  const mid = sma(close, n), sd = stdev(close, n);
  const upper = mid.map((m, i) => m + k * sd[i]);
  const lower = mid.map((m, i) => m - k * sd[i]);
  const width = mid.map((m, i) => ((upper[i] - lower[i]) / m) * 100);
  const pctB = close.map((c, i) => (c - lower[i]) / (upper[i] - lower[i]));
  return { mid, upper, lower, width, pctB };
}

export function trueRange(c: Candle[]): number[] {
  return c.map((k, i) => (i === 0 ? k.h - k.l : Math.max(k.h - k.l, Math.abs(k.h - c[i - 1].c), Math.abs(k.l - c[i - 1].c))));
}

export function atr(c: Candle[], n = 14): number[] {
  return rma(trueRange(c), n);
}

export function adx(c: Candle[], n = 14) {
  const pdm = [0], ndm = [0];
  for (let i = 1; i < c.length; i++) {
    const up = c[i].h - c[i - 1].h, dn = c[i - 1].l - c[i].l;
    pdm.push(up > dn && up > 0 ? up : 0);
    ndm.push(dn > up && dn > 0 ? dn : 0);
  }
  const tr = rma(trueRange(c), n), sp = rma(pdm, n), sn = rma(ndm, n);
  const pdi = tr.map((t, i) => (100 * sp[i]) / t);
  const ndi = tr.map((t, i) => (100 * sn[i]) / t);
  const dx = pdi.map((p, i) => (100 * Math.abs(p - ndi[i])) / (p + ndi[i] || 1));
  const first = dx.findIndex((v) => !Number.isNaN(v));
  const adxS = NaNs(c.length);
  if (first >= 0) {
    const a = rma(dx.slice(first), n);
    for (let i = 0; i < a.length; i++) adxS[i + first] = a[i];
  }
  return { adx: adxS, pdi, ndi };
}

export function stochRsi(close: number[], rsiN = 14, stochN = 14, kN = 3, dN = 3) {
  const r = rsi(close, rsiN);
  const raw = NaNs(close.length);
  for (let i = 0; i < r.length; i++) {
    if (i < stochN - 1) continue;
    const w = r.slice(i - stochN + 1, i + 1);
    if (w.some(Number.isNaN)) continue;
    const lo = Math.min(...w), hi = Math.max(...w);
    raw[i] = hi === lo ? 50 : ((r[i] - lo) / (hi - lo)) * 100;
  }
  const fv = raw.findIndex((v) => !Number.isNaN(v));
  const k = NaNs(close.length), d = NaNs(close.length);
  if (fv >= 0) {
    const ks = sma(raw.slice(fv), kN);
    for (let i = 0; i < ks.length; i++) k[i + fv] = ks[i];
    const fk = k.findIndex((v) => !Number.isNaN(v));
    if (fk >= 0) {
      const ds = sma(k.slice(fk), dN);
      for (let i = 0; i < ds.length; i++) d[i + fk] = ds[i];
    }
  }
  return { k, d };
}

export function obv(c: Candle[]): number[] {
  const out = [0];
  for (let i = 1; i < c.length; i++) out.push(out[i - 1] + (c[i].c > c[i - 1].c ? c[i].v : c[i].c < c[i - 1].c ? -c[i].v : 0));
  return out;
}

/** Anchored VWAP from index `from` (typical price). */
export function vwap(c: Candle[], from = 0): number[] {
  const out = NaNs(c.length);
  let pv = 0, vv = 0;
  for (let i = from; i < c.length; i++) {
    const tp = (c[i].h + c[i].l + c[i].c) / 3;
    pv += tp * c[i].v;
    vv += c[i].v;
    out[i] = vv > 0 ? pv / vv : tp;
  }
  return out;
}

export function mfi(c: Candle[], n = 14): number[] {
  const out = NaNs(c.length);
  const tp = c.map((k) => (k.h + k.l + k.c) / 3);
  for (let i = n; i < c.length; i++) {
    let pos = 0, neg = 0;
    for (let j = i - n + 1; j <= i; j++) {
      const flow = tp[j] * c[j].v;
      if (tp[j] > tp[j - 1]) pos += flow;
      else if (tp[j] < tp[j - 1]) neg += flow;
    }
    out[i] = neg === 0 ? 100 : 100 - 100 / (1 + pos / neg);
  }
  return out;
}

/** Chaikin Money Flow */
export function cmf(c: Candle[], n = 20): number[] {
  const mfv = c.map((k) => (k.h === k.l ? 0 : ((k.c - k.l - (k.h - k.c)) / (k.h - k.l)) * k.v));
  const out = NaNs(c.length);
  for (let i = n - 1; i < c.length; i++) {
    let a = 0, b = 0;
    for (let j = i - n + 1; j <= i; j++) {
      a += mfv[j];
      b += c[j].v;
    }
    out[i] = b === 0 ? 0 : a / b;
  }
  return out;
}

export function supertrend(c: Candle[], n = 10, mult = 3) {
  const a = atr(c, n);
  const line = NaNs(c.length);
  const dir = new Array<number>(c.length).fill(0);
  let upper = NaN, lower = NaN;
  for (let i = 0; i < c.length; i++) {
    if (Number.isNaN(a[i])) continue;
    const hl2 = (c[i].h + c[i].l) / 2;
    const bu = hl2 + mult * a[i], bl = hl2 - mult * a[i];
    upper = Number.isNaN(upper) || bu < upper || c[i - 1]?.c > upper ? bu : upper;
    lower = Number.isNaN(lower) || bl > lower || c[i - 1]?.c < lower ? bl : lower;
    const prevDir = dir[i - 1] || 1;
    let d = prevDir;
    if (prevDir === 1 && c[i].c < lower) d = -1;
    else if (prevDir === -1 && c[i].c > upper) d = 1;
    dir[i] = d;
    line[i] = d === 1 ? lower : upper;
  }
  return { line, dir };
}

/** Kaufman efficiency ratio: |net move| / path length. 1 = perfectly trending, 0 = pure noise. */
export function efficiencyRatio(close: number[], n = 20): number {
  if (close.length <= n) return NaN;
  const end = close.length - 1;
  const net = Math.abs(close[end] - close[end - n]);
  let path = 0;
  for (let i = end - n + 1; i <= end; i++) path += Math.abs(close[i] - close[i - 1]);
  return path === 0 ? 0 : net / path;
}

/** Hurst exponent via rescaled range on log returns. >0.55 trending, <0.45 mean-reverting. */
export function hurst(close: number[]): number {
  const r: number[] = [];
  for (let i = 1; i < close.length; i++) if (close[i] > 0 && close[i - 1] > 0) r.push(Math.log(close[i] / close[i - 1]));
  if (r.length < 64) return NaN;
  const sizes: number[] = [];
  for (let s = 8; s <= r.length / 2; s = Math.floor(s * 1.6)) sizes.push(s);
  const xs: number[] = [], ys: number[] = [];
  for (const s of sizes) {
    const rs: number[] = [];
    for (let start = 0; start + s <= r.length; start += s) {
      const w = r.slice(start, start + s);
      const m = w.reduce((a, b) => a + b, 0) / s;
      let cum = 0, mn = Infinity, mx = -Infinity, sq = 0;
      for (const v of w) {
        cum += v - m;
        mn = Math.min(mn, cum);
        mx = Math.max(mx, cum);
        sq += (v - m) ** 2;
      }
      const sd = Math.sqrt(sq / s);
      if (sd > 0) rs.push((mx - mn) / sd);
    }
    if (rs.length) {
      xs.push(Math.log(s));
      ys.push(Math.log(rs.reduce((a, b) => a + b, 0) / rs.length));
    }
  }
  return linreg(xs, ys).slope;
}

export function linreg(xs: number[], ys: number[]) {
  const n = xs.length;
  if (n < 2) return { slope: NaN, intercept: NaN, r2: NaN };
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  const slope = sxx === 0 ? 0 : sxy / sxx;
  return { slope, intercept: my - slope * mx, r2: sxx === 0 || syy === 0 ? 0 : (sxy * sxy) / (sxx * syy) };
}

/** Realized volatility of log returns, annualised from the bar length in seconds. */
export function realizedVol(close: number[], barSec: number, n = 50): number {
  const r: number[] = [];
  for (let i = Math.max(1, close.length - n); i < close.length; i++) if (close[i - 1] > 0) r.push(Math.log(close[i] / close[i - 1]));
  if (r.length < 5) return NaN;
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  const sd = Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1));
  return sd * Math.sqrt((365 * 86400) / barSec) * 100;
}

export function zscoreLast(x: number[], n = 50): number {
  if (x.length < n + 1) return NaN;
  const w = x.slice(-n - 1, -1);
  const m = w.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(w.reduce((a, b) => a + (b - m) ** 2, 0) / n);
  return sd === 0 ? 0 : (x[x.length - 1] - m) / sd;
}

/** Percentile rank of the last value within the trailing window (0..100). */
export function percentileRank(x: number[], n = 200): number {
  const w = x.slice(-n).filter((v) => !Number.isNaN(v));
  if (w.length < 10) return NaN;
  const last = w[w.length - 1];
  return (w.filter((v) => v <= last).length / w.length) * 100;
}

export const last = (x: number[]) => x[x.length - 1];
export const prev = (x: number[], k = 1) => x[x.length - 1 - k];
