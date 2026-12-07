import { type Candle, linreg } from "./indicators.ts";

export interface Pivot { i: number; t: number; price: number; kind: "high" | "low"; label?: "HH" | "HL" | "LH" | "LL" }

/** Fractal pivots: a high/low that is the extreme of `left` bars before and `right` bars after. */
export function pivots(c: Candle[], left = 3, right = 3): Pivot[] {
  const out: Pivot[] = [];
  for (let i = left; i < c.length - right; i++) {
    let isH = true, isL = true;
    for (let j = i - left; j <= i + right; j++) {
      if (j === i) continue;
      if (c[j].h >= c[i].h) isH = false;
      if (c[j].l <= c[i].l) isL = false;
    }
    if (isH) out.push({ i, t: c[i].t, price: c[i].h, kind: "high" });
    if (isL) out.push({ i, t: c[i].t, price: c[i].l, kind: "low" });
  }
  // label structure
  let lastH: Pivot | null = null, lastL: Pivot | null = null;
  for (const p of out) {
    if (p.kind === "high") {
      if (lastH) p.label = p.price > lastH.price ? "HH" : "LH";
      lastH = p;
    } else {
      if (lastL) p.label = p.price > lastL.price ? "HL" : "LL";
      lastL = p;
    }
  }
  return out;
}

export interface StructureRead {
  bias: "bullish" | "bearish" | "range";
  lastHigh: Pivot | null;
  lastLow: Pivot | null;
  sequence: string[];
  bos: { dir: "up" | "down"; level: number; i: number } | null; // break of structure (continuation)
  choch: { dir: "up" | "down"; level: number; i: number } | null; // change of character (reversal)
}

export function marketStructure(c: Candle[], pv: Pivot[]): StructureRead {
  const highs = pv.filter((p) => p.kind === "high");
  const lows = pv.filter((p) => p.kind === "low");
  const lastHigh = highs.at(-1) ?? null, lastLow = lows.at(-1) ?? null;
  const recent = pv.slice(-6).map((p) => p.label).filter(Boolean) as string[];
  const bull = recent.filter((l) => l === "HH" || l === "HL").length;
  const bear = recent.filter((l) => l === "LH" || l === "LL").length;
  const bias: StructureRead["bias"] = bull >= bear + 2 ? "bullish" : bear >= bull + 2 ? "bearish" : "range";
  let bos: StructureRead["bos"] = null, choch: StructureRead["choch"] = null;
  const close = c.at(-1)!.c;
  // find first close beyond the latest swing levels after they formed
  if (lastHigh) {
    for (let i = lastHigh.i + 1; i < c.length; i++) {
      if (c[i].c > lastHigh.price) {
        const ev = { dir: "up" as const, level: lastHigh.price, i };
        if (bias === "bearish") choch = ev;
        else bos = ev;
        break;
      }
    }
  }
  if (lastLow) {
    for (let i = lastLow.i + 1; i < c.length; i++) {
      if (c[i].c < lastLow.price) {
        const ev = { dir: "down" as const, level: lastLow.price, i };
        if (bias === "bullish") choch = ev;
        else if (!bos || ev.i > bos.i) bos = ev;
        break;
      }
    }
  }
  void close;
  return { bias, lastHigh, lastLow, sequence: recent, bos, choch };
}

export interface Zone { price: number; lo: number; hi: number; touches: number; strength: number; kind: "support" | "resistance"; lastTouchT: number }

/** Cluster pivot prices into S/R zones (tolerance ~0.6 ATR), weighted by touches, volume and recency. */
export function srZones(c: Candle[], pv: Pivot[], atrNow: number, maxEach = 4): { supports: Zone[]; resistances: Zone[] } {
  const price = c.at(-1)!.c;
  const tol = Math.max(atrNow * 0.6, price * 0.002);
  const pts = pv.map((p) => ({ price: p.price, i: p.i, t: p.t, v: c[p.i].v }));
  pts.sort((a, b) => a.price - b.price);
  const clusters: { members: typeof pts }[] = [];
  // greedy clustering against the cluster's anchor (first member) so zones can't chain across a whole range
  for (const p of pts) {
    const lastC = clusters.at(-1);
    if (lastC && p.price - lastC.members[0].price <= tol * 1.5) lastC.members.push(p);
    else clusters.push({ members: [p] });
  }
  const maxV = Math.max(...c.map((k) => k.v), 1);
  const zones: Zone[] = clusters.map((cl) => {
    const prices = cl.members.map((m) => m.price);
    const mean = prices.reduce((a, b) => a + b, 0) / prices.length;
    const recency = Math.max(...cl.members.map((m) => m.i)) / c.length;
    const vol = cl.members.reduce((a, m) => a + m.v, 0) / maxV;
    return {
      price: mean,
      lo: Math.min(...prices),
      hi: Math.max(...prices),
      touches: cl.members.length,
      strength: cl.members.length * 1.0 + vol * 0.5 + recency * 1.5,
      kind: mean < price ? "support" : "resistance",
      lastTouchT: Math.max(...cl.members.map((m) => m.t)),
    };
  });
  const supports = zones.filter((z) => z.kind === "support").sort((a, b) => b.price - a.price).slice(0, maxEach);
  const resistances = zones.filter((z) => z.kind === "resistance").sort((a, b) => a.price - b.price).slice(0, maxEach);
  return { supports, resistances };
}

export interface Trendline { kind: "support" | "resistance"; slope: number; intercept: number; touches: number; valueNow: number; fromT: number; r2: number; broken: boolean }

/** Best trendline through recent swing lows (support) or highs (resistance), scored by touches with no closes through it. */
export function trendlines(c: Candle[], pv: Pivot[], atrNow: number): Trendline[] {
  const out: Trendline[] = [];
  const n = c.length;
  for (const kind of ["low", "high"] as const) {
    const ps = pv.filter((p) => p.kind === kind).slice(-8);
    let best: Trendline | null = null;
    for (let a = 0; a < ps.length; a++) {
      for (let b = a + 1; b < ps.length; b++) {
        const p1 = ps[a], p2 = ps[b];
        if (p2.i - p1.i < 5) continue;
        const slope = (p2.price - p1.price) / (p2.i - p1.i);
        const intercept = p1.price - slope * p1.i;
        const tol = atrNow * 0.35;
        let touches = 0, violations = 0;
        for (let i = p1.i; i < n; i++) {
          const y = slope * i + intercept;
          if (kind === "low") {
            if (Math.abs(c[i].l - y) <= tol) touches++;
            if (c[i].c < y - tol && i < n - 1) violations++;
          } else {
            if (Math.abs(c[i].h - y) <= tol) touches++;
            if (c[i].c > y + tol && i < n - 1) violations++;
          }
        }
        if (violations > 1 || touches < 3) continue;
        const xs = ps.slice(a, b + 1).map((p) => p.i), ys = ps.slice(a, b + 1).map((p) => p.price);
        const fit = linreg(xs, ys);
        const valueNow = slope * (n - 1) + intercept;
        const lastClose = c[n - 1].c;
        const broken = kind === "low" ? lastClose < valueNow - tol : lastClose > valueNow + tol;
        const cand: Trendline = { kind: kind === "low" ? "support" : "resistance", slope, intercept, touches, valueNow, fromT: p1.t, r2: fit.r2, broken };
        if (!best || cand.touches > best.touches || (cand.touches === best.touches && p1.i > (best.fromT ?? 0))) best = cand;
      }
    }
    if (best) out.push(best);
  }
  return out;
}

/** Volume profile: distribute each candle's volume across its high-low range. */
export function volumeProfile(c: Candle[], bins = 48) {
  const lo = Math.min(...c.map((k) => k.l)), hi = Math.max(...c.map((k) => k.h));
  if (!(hi > lo)) return null;
  const step = (hi - lo) / bins;
  const vol = new Array<number>(bins).fill(0);
  for (const k of c) {
    const a = Math.max(0, Math.floor((k.l - lo) / step)), b = Math.min(bins - 1, Math.floor((k.h - lo) / step));
    const share = k.v / (b - a + 1);
    for (let i = a; i <= b; i++) vol[i] += share;
  }
  const total = vol.reduce((x, y) => x + y, 0);
  let poc = 0;
  for (let i = 1; i < bins; i++) if (vol[i] > vol[poc]) poc = i;
  let inVA = vol[poc], a = poc, b = poc;
  while (inVA < total * 0.7 && (a > 0 || b < bins - 1)) {
    const left = a > 0 ? vol[a - 1] : -1, right = b < bins - 1 ? vol[b + 1] : -1;
    if (right >= left) inVA += vol[++b];
    else inVA += vol[--a];
  }
  const mid = (i: number) => lo + (i + 0.5) * step;
  return { poc: mid(poc), vah: lo + (b + 1) * step, val: lo + a * step, bins: vol.map((v, i) => ({ price: mid(i), vol: v })) };
}

export interface FVG { dir: "bull" | "bear"; top: number; bottom: number; t: number; filled: boolean }
export function fairValueGaps(c: Candle[], lookback = 120): FVG[] {
  const out: FVG[] = [];
  const start = Math.max(2, c.length - lookback);
  for (let i = start; i < c.length; i++) {
    const a = c[i - 2], k = c[i];
    if (a.h < k.l) out.push({ dir: "bull", bottom: a.h, top: k.l, t: c[i - 1].t, filled: false });
    if (a.l > k.h) out.push({ dir: "bear", top: a.l, bottom: k.h, t: c[i - 1].t, filled: false });
  }
  for (const g of out) {
    const after = c.filter((k) => k.t > g.t);
    g.filled = after.some((k) => (g.dir === "bull" ? k.l <= g.bottom : k.h >= g.top));
  }
  return out.filter((g) => !g.filled).slice(-6);
}

/** Liquidity sweep: wick through a prior swing, close back inside, on the last `within` bars. */
export function liquiditySweeps(c: Candle[], pv: Pivot[], within = 5) {
  const out: { dir: "bull" | "bear"; level: number; t: number }[] = [];
  for (let i = Math.max(0, c.length - within); i < c.length; i++) {
    const k = c[i];
    const priorLows = pv.filter((p) => p.kind === "low" && p.i < i - 2).slice(-3);
    const priorHighs = pv.filter((p) => p.kind === "high" && p.i < i - 2).slice(-3);
    for (const p of priorLows) if (k.l < p.price && k.c > p.price) out.push({ dir: "bull", level: p.price, t: k.t });
    for (const p of priorHighs) if (k.h > p.price && k.c < p.price) out.push({ dir: "bear", level: p.price, t: k.t });
  }
  return out;
}
