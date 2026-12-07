import { AGENT, drawGlyph, rgba } from "../pixel/glyphs";

type Face = "idle" | "work" | "think" | "happy" | "alert" | "error";
type Pose = "idle" | "walk" | "work" | "point";

/**
 * Chart crew: the same pixel agents as Agent HQ, living on the price chart.
 * Chartist climbs across candle tops, inspects and measures candles, draws
 * support/resistance by walking along them and flags patterns. Sentinel patrols
 * the level it guards and calls breaks. Flow catches live trades. Arbiter paces
 * at the newest candle and announces the bias. Reading tasks come from the
 * Chartist's real analysis; between tasks they keep working, never frozen.
 */

export interface CrewApi {
  x: (logicalIndex: number) => number | null;
  y: (price: number) => number | null;
  data: () => { t: number; o: number; h: number; l: number; c: number; v: number }[];
  visible: () => { from: number; to: number } | null;
  colors: () => { text: string; muted: string; surface: string; line: string; up: string; down: string; accent: string; dark: boolean };
}

type CrewId = "chartist" | "sentinel" | "flow" | "arbiter";

type Task =
  | { k: "walk"; to: number; onPrice?: number; line?: Line; speed?: number }
  | { k: "say"; text: string; ms: number; tone?: "up" | "down" | "warn" | "info" }
  | { k: "wait"; ms: number }
  | { k: "inspect"; ms: number; face?: Face }
  | { k: "point"; ms: number }
  | { k: "do"; fn: () => void }
  | { k: "face"; face: Face; ms: number };

interface Char {
  id: CrewId;
  idx: number;
  price: number | null;
  facing: 1 | -1;
  pose: Pose;
  face: Face;
  faceUntil: number;
  tasks: Task[];
  cur: (Task & { started: number }) | null;
  bubble: { text: string; until: number; tone?: string } | null;
  nextIdle: number;
  guard: number | null;
}

interface Line { price: number; from: number; progress: number; color: string; label: string; kind: "support" | "resistance"; born: number }
interface Mark { idx: number; price: number; label: string; dir: "bull" | "bear" | "neutral"; born: number }
interface Coin { idx: number; side: "buy" | "sell"; usd: number; born: number; dur: number; label: string }
interface Stamp { idx: number; price: number; text: string; color: string; born: number }
interface Ruler { a: number; b: number; pa: number; pb: number; born: number; label: string }

export class PixelCrew {
  private ctx: CanvasRenderingContext2D;
  private raf = 0;
  private last = performance.now();
  private chars: Record<CrewId, Char>;
  private lines: Line[] = [];
  private marks: Mark[] = [];
  private coins: Coin[] = [];
  private stamps: Stamp[] = [];
  private rulers: Ruler[] = [];
  private lastBias: string | null = null;
  private lastScore: number | null = null;
  private seenPatterns = new Set<string>();
  private seenStrategies = new Set<string>();
  private reading: any = null;
  speed = 1;
  enabled = true;
  onStatus?: (s: Record<string, string>) => void;

  constructor(private canvas: HTMLCanvasElement, private api: CrewApi) {
    this.ctx = canvas.getContext("2d")!;
    const mk = (id: CrewId): Char => ({ id, idx: 0, price: null, facing: 1, pose: "idle", face: "idle", faceUntil: 0, tasks: [], cur: null, bubble: null, nextIdle: 0, guard: null });
    this.chars = { chartist: mk("chartist"), sentinel: mk("sentinel"), flow: mk("flow"), arbiter: mk("arbiter") };
    this.raf = requestAnimationFrame(this.loop);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
  }

  // ── helpers ────────────────────────────────────────────────────────────
  private n() {
    return this.api.data().length;
  }
  private idxOf(t: number) {
    const d = this.api.data();
    let lo = 0, hi = d.length - 1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (d[m].t === t) return m;
      if (d[m].t < t) lo = m + 1;
      else hi = m - 1;
    }
    return Math.max(0, Math.min(d.length - 1, lo));
  }
  private topAt(idx: number) {
    const d = this.api.data();
    if (!d.length) return 0;
    const i = Math.max(0, Math.min(d.length - 1, Math.floor(idx)));
    const j = Math.min(d.length - 1, i + 1);
    const f = Math.max(0, Math.min(1, idx - i));
    // climb: walk on the higher of body top and a little below the wick so they "stand" on the candle
    const top = (k: number) => Math.max(d[k].o, d[k].c) + (d[k].h - Math.max(d[k].o, d[k].c)) * 0.25;
    return top(i) * (1 - f) + top(j) * f;
  }
  private visFrom() {
    const v = this.api.visible();
    return v ? Math.max(0, Math.ceil(v.from) + 2) : Math.max(0, this.n() - 80);
  }
  private end() {
    return Math.max(0, this.n() - 1);
  }
  private q(id: CrewId, ...tasks: Task[]) {
    this.chars[id].tasks.push(...tasks);
  }
  private fmt(p: number) {
    if (!Number.isFinite(p)) return "n/a";
    if (p >= 1) return `$${p.toFixed(p >= 100 ? 2 : 4)}`;
    return `$${p.toPrecision(4)}`;
  }
  private rand(a: number, b: number) {
    return a + Math.random() * (b - a);
  }

  // ── reactions to real data ─────────────────────────────────────────────
  onReading(rd: any) {
    if (!rd || !this.n()) return;
    const first = !this.reading;
    this.reading = rd;
    const end = this.end();
    if (first) {
      const from = this.visFrom();
      const span = Math.max(20, end - from);
      Object.assign(this.chars.chartist, { idx: from, price: null, tasks: [], cur: null, facing: 1 });
      Object.assign(this.chars.arbiter, { idx: end, price: null, tasks: [], cur: null, facing: -1 });
      Object.assign(this.chars.flow, { idx: end - span * 0.12, price: null, tasks: [], cur: null, facing: 1 });
      Object.assign(this.chars.sentinel, { idx: end - span * 0.3, price: null, tasks: [], cur: null, facing: 1 });
      this.lines = [];
      this.marks = [];
      this.rulers = [];
      this.seenPatterns.clear();
      this.seenStrategies.clear();

      // Chartist: read, then draw levels while walking them, then flag patterns
      this.q("chartist", { k: "face", face: "think", ms: 1200 }, { k: "say", text: `Reading the ${rd.tf} chart`, ms: 1500 }, { k: "walk", to: from + span * 0.25 }, { k: "inspect", ms: 900 }, { k: "walk", to: from + span * 0.55 }, { k: "say", text: `${rd.trend.emaStack.replace(/ \(.*\)/, "")}, RSI ${rd.indicators.rsi.toFixed(0)}`, ms: 2200 });
      const levels = [
        ...(rd.levels.resistances ?? []).slice(0, 2).map((z: any, i: number) => ({ z, kind: "resistance" as const, label: `R${i + 1}` })),
        ...(rd.levels.supports ?? []).slice(0, 2).map((z: any, i: number) => ({ z, kind: "support" as const, label: `S${i + 1}` })),
      ];
      for (const L of levels) {
        const start = Math.max(this.visFrom(), this.idxOf(L.z.lastTouchT) - 6);
        const line: Line = { price: L.z.price, from: start, progress: start, color: L.kind === "support" ? "up" : "down", label: `${L.label} ${this.fmt(L.z.price)} · ${L.z.touches}×`, kind: L.kind, born: performance.now() };
        this.q("chartist", { k: "walk", to: start }, { k: "inspect", ms: 700 }, { k: "say", text: `${L.kind === "support" ? "Support" : "Resistance"} ${this.fmt(L.z.price)}, ${L.z.touches} touches`, ms: 1400 }, { k: "do", fn: () => this.lines.push(line) }, { k: "walk", to: end + 0.5, onPrice: L.z.price, line, speed: 1.5 });
      }
      for (const p of (rd.patterns ?? []).filter((p: any) => p.dir !== "neutral").slice(0, 3)) {
        const i = this.idxOf(p.t);
        this.seenPatterns.add(p.name);
        this.q("chartist", { k: "walk", to: i }, { k: "inspect", ms: 800 }, { k: "do", fn: () => this.marks.push({ idx: i, price: this.topAt(i), label: p.name.replace(/ \(.*\)/, ""), dir: p.dir, born: performance.now() }) }, { k: "point", ms: 900 }, { k: "say", text: p.name, ms: 1500, tone: p.dir === "bull" ? "up" : "down" });
      }
      if (rd.desk) {
        this.q("chartist", { k: "face", face: "think", ms: 900 }, { k: "say", text: `${rd.desk.regime[0].toUpperCase()}${rd.desk.regime.slice(1)} market, testing 12 strategies`, ms: 2000 });
        for (const st of (rd.desk.active ?? []).slice(0, 2)) {
          this.seenStrategies.add(st.id + st.dir);
          this.q("chartist", { k: "walk", to: end - 1 }, { k: "point", ms: 700 }, { k: "say", text: this.stratLine(st), ms: 2600, tone: st.dir > 0 ? "up" : "down" });
        }
      }
      this.q("chartist", { k: "walk", to: end - 2 }, { k: "do", fn: () => this.announce(rd, true) });

      const near = [...(rd.levels.supports ?? []), ...(rd.levels.resistances ?? [])].sort((a: any, b: any) => Math.abs(a.price - rd.close) - Math.abs(b.price - rd.close))[0];
      this.chars.sentinel.guard = near?.price ?? null;
      this.q("sentinel", { k: "face", face: "think", ms: 1500 }, { k: "wait", ms: 2200 });
      if (near) this.q("sentinel", { k: "walk", to: end - 6, onPrice: near.price }, { k: "say", text: `Guarding ${near.price < rd.close ? "support" : "resistance"} ${this.fmt(near.price)}`, ms: 2600, tone: "warn" });
      this.q("flow", { k: "say", text: "Watching the tape", ms: 1600 });
      this.q("arbiter", { k: "face", face: "think", ms: 2400 }, { k: "say", text: "Waiting for the crew", ms: 1800 });
      this.lastBias = rd.bias;
      this.lastScore = rd.score;
      this.status();
      return;
    }
    for (const p of (rd.patterns ?? []).filter((p: any) => p.dir !== "neutral")) {
      if (this.seenPatterns.has(p.name)) continue;
      this.seenPatterns.add(p.name);
      const i = this.idxOf(p.t);
      this.chars.chartist.tasks = [];
      this.q("chartist", { k: "face", face: "alert", ms: 600 }, { k: "walk", to: i, speed: 1.6 }, { k: "inspect", ms: 700 }, { k: "do", fn: () => this.marks.push({ idx: i, price: this.topAt(i), label: p.name.replace(/ \(.*\)/, ""), dir: p.dir, born: performance.now() }) }, { k: "point", ms: 800 }, { k: "say", text: `New: ${p.name}`, ms: 2000, tone: p.dir === "bull" ? "up" : "down" });
    }
    for (const st of rd.desk?.active ?? []) {
      if (this.seenStrategies.has(st.id + st.dir)) continue;
      this.seenStrategies.add(st.id + st.dir);
      this.q("chartist", { k: "face", face: "alert", ms: 600 }, { k: "walk", to: this.end(), speed: 1.6 }, { k: "point", ms: 700 }, { k: "say", text: `New: ${this.stratLine(st)}`, ms: 2800, tone: st.dir > 0 ? "up" : "down" });
    }
    if (rd.bias !== this.lastBias || (this.lastScore !== null && Math.abs(rd.score - this.lastScore) > 0.08)) this.announce(rd, false);
    const prev = this.api.data().at(-2)?.c;
    if (prev !== undefined) {
      for (const L of this.lines) {
        if (L.kind === "resistance" && prev <= L.price && rd.close > L.price) this.breakAlert(L, "Breakout", "up");
        if (L.kind === "support" && prev >= L.price && rd.close < L.price) this.breakAlert(L, "Breakdown", "down");
      }
    }
    this.lastBias = rd.bias;
    this.lastScore = rd.score;
    this.status();
  }

  private breakAlert(L: Line, text: string, tone: "up" | "down") {
    const end = this.end();
    this.chars.sentinel.tasks = [];
    this.q("sentinel", { k: "face", face: "alert", ms: 2500 }, { k: "walk", to: end, speed: 2.4 }, { k: "do", fn: () => this.stamps.push({ idx: end, price: L.price, text: tone === "up" ? "▲" : "✕", color: tone, born: performance.now() }) }, { k: "point", ms: 900 }, { k: "say", text: `${text} through ${L.label.split(" ")[0]} ${this.fmt(L.price)}`, ms: 3000, tone });
  }

  private stratLine(st: any) {
    const side = st.dir > 0 ? "long" : "short";
    const rec = st.n >= 8 ? `won ${Math.round((st.winRate ?? 0) * 100)}% of ${st.n} here` : st.n ? `only ${st.n} past setups` : "first time on this chart";
    return `${st.name}, ${side}, ${rec}`;
  }

  private announce(rd: any, first: boolean) {
    const word = rd.bias === "bullish" ? "Bullish" : rd.bias === "bearish" ? "Bearish" : "Neutral";
    const delta = !first && this.lastScore !== null ? `, was ${this.lastScore >= 0 ? "+" : ""}${this.lastScore.toFixed(2)}` : "";
    this.q("arbiter", { k: "walk", to: this.end() + 0.2 }, { k: "face", face: rd.bias === "bullish" ? "happy" : rd.bias === "bearish" ? "alert" : "think", ms: 2400 }, { k: "point", ms: 700 }, { k: "say", text: `${word} ${rd.score >= 0 ? "+" : ""}${rd.score.toFixed(2)}${delta} · ${rd.structure.bias} structure`, ms: 4200, tone: rd.bias === "bullish" ? "up" : rd.bias === "bearish" ? "down" : "info" });
  }

  onCandle(k: { t: number; o: number; c: number; h: number; l: number; v: number }, isNew: boolean) {
    if (!this.reading) return;
    const end = this.end();
    this.chars.arbiter.idx = Math.max(this.chars.arbiter.idx, end - 3);
    if (isNew) {
      const d = this.api.data();
      const prev = d.at(-2);
      const chg = prev ? ((k.c - prev.c) / prev.c) * 100 : 0;
      const c = this.chars.chartist;
      if (c.tasks.length < 2) {
        c.tasks = [];
        this.q("chartist", { k: "walk", to: end, speed: 1.4 }, { k: "inspect", ms: 900 }, { k: "say", text: `New ${this.reading.tf} candle ${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%`, ms: 1800, tone: chg >= 0 ? "up" : "down" });
      }
      if (this.chars.flow.tasks.length < 1) this.q("flow", { k: "walk", to: Math.max(0, end - 5) });
    }
  }

  onTrade(t: { side: "buy" | "sell"; usd: number | null }) {
    if (!this.reading || !t.usd) return;
    const big = t.usd >= 5000;
    const usd = t.usd >= 1000 ? `$${(t.usd / 1000).toFixed(1)}K` : `$${t.usd.toFixed(0)}`;
    this.coins.push({ idx: this.chars.flow.idx, side: t.side, usd: t.usd, born: performance.now(), dur: big ? 1600 : 1100, label: `${t.side === "buy" ? "+" : "−"}${usd}` });
    if (this.coins.length > 40) this.coins.shift();
    const f = this.chars.flow;
    f.face = t.side === "buy" ? "happy" : "alert";
    f.faceUntil = performance.now() + 700;
    if (big) this.q("flow", { k: "point", ms: 600 }, { k: "say", text: `Whale ${t.side} ${usd}`, ms: 2200, tone: t.side === "buy" ? "up" : "down" });
  }

  private status() {
    const rd = this.reading;
    if (!rd) return;
    this.onStatus?.({
      chartist: `${this.lines.length} levels · ${this.marks.length} patterns`,
      sentinel: this.stamps.length ? `${this.stamps.length} level breaks` : this.chars.sentinel.guard ? `guarding ${this.fmt(this.chars.sentinel.guard)}` : "on patrol",
      flow: `${this.coins.length} recent prints`,
      arbiter: `${rd.bias} ${rd.score >= 0 ? "+" : ""}${rd.score.toFixed(2)}`,
    });
  }

  // ── continuous behaviour between reading tasks ─────────────────────────
  private idle(c: Char, now: number) {
    const end = this.end();
    const from = this.visFrom();
    const d = this.api.data();
    if (!d.length) return;
    if (c.id === "chartist") {
      const r = Math.random();
      const i = Math.round(this.rand(Math.max(from, end - 60), end));
      const k = d[i];
      if (r < 0.45) {
        const body = ((k.c - k.o) / k.o) * 100;
        const avgV = d.slice(Math.max(0, i - 20), i).reduce((s, x) => s + x.v, 0) / Math.max(1, Math.min(20, i));
        const vx = avgV > 0 ? k.v / avgV : 0;
        const say = vx > 1.8 ? `Volume ${vx.toFixed(1)}× average here` : Math.abs(body) > 1 ? `${body > 0 ? "Strong close" : "Heavy sell"} ${body >= 0 ? "+" : ""}${body.toFixed(2)}%` : `High ${this.fmt(k.h)}`;
        this.q("chartist", { k: "walk", to: i }, { k: "inspect", ms: this.rand(700, 1300) }, { k: "say", text: say, ms: 1500, tone: body >= 0 ? "up" : "down" });
      } else if (r < 0.7) {
        // measure a swing between a local low and high with a ruler
        const a = Math.max(from, i - 12);
        let lo = a, hi = a;
        for (let j = a; j <= i; j++) {
          if (d[j].l < d[lo].l) lo = j;
          if (d[j].h > d[hi].h) hi = j;
        }
        const [p, q] = lo < hi ? [lo, hi] : [hi, lo];
        const pa = lo < hi ? d[lo].l : d[hi].h, pb = lo < hi ? d[hi].h : d[lo].l;
        const pct = ((pb - pa) / pa) * 100;
        this.q("chartist", { k: "walk", to: p }, { k: "point", ms: 500 }, { k: "do", fn: () => this.rulers.push({ a: p, b: q, pa, pb, born: performance.now(), label: `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}% in ${q - p} bars` }) }, { k: "walk", to: q, speed: 0.9 }, { k: "say", text: `Swing ${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%`, ms: 1400, tone: pct >= 0 ? "up" : "down" });
      } else {
        this.q("chartist", { k: "face", face: "think", ms: 1400 }, { k: "wait", ms: this.rand(900, 1600) }, { k: "walk", to: Math.round(this.rand(end - 25, end)) });
      }
      c.nextIdle = now + this.rand(1200, 2600) / this.speed;
    } else if (c.id === "sentinel") {
      const g = c.guard;
      const a = end - this.rand(14, 22), b = end - this.rand(2, 6);
      this.q("sentinel", { k: "walk", to: c.idx < (a + b) / 2 ? b : a, onPrice: g ?? undefined, speed: 0.7 }, { k: "face", face: Math.random() < 0.3 ? "alert" : "idle", ms: 900 }, { k: "wait", ms: this.rand(600, 1400) });
      c.nextIdle = now + this.rand(500, 1500) / this.speed;
    } else if (c.id === "flow") {
      const r = Math.random();
      if (r < 0.5) this.q("flow", { k: "walk", to: Math.max(from, end - this.rand(3, 9)), speed: 0.8 });
      else this.q("flow", { k: "do", fn: () => (c.facing = (c.facing * -1) as 1 | -1) }, { k: "inspect", ms: this.rand(500, 1100) });
      c.nextIdle = now + this.rand(1200, 2800) / this.speed;
    } else {
      const r = Math.random();
      if (r < 0.6) this.q("arbiter", { k: "walk", to: end - this.rand(0, 4), speed: 0.6 }, { k: "face", face: "think", ms: 1200 });
      else if (this.reading) this.q("arbiter", { k: "inspect", ms: 900 }, { k: "say", text: `Holding ${this.reading.bias}, ${this.reading.score >= 0 ? "+" : ""}${this.reading.score.toFixed(2)}`, ms: 1800 });
      c.nextIdle = now + this.rand(2500, 5000) / this.speed;
    }
  }

  // ── simulation ─────────────────────────────────────────────────────────
  private step(c: Char, dt: number, now: number) {
    if (c.faceUntil && now > c.faceUntil) {
      c.face = "idle";
      c.faceUntil = 0;
    }
    if (!c.cur && !c.tasks.length && now > c.nextIdle && this.reading) this.idle(c, now);
    if (!c.cur && c.tasks.length) c.cur = { ...c.tasks.shift()!, started: now } as any;
    const t = c.cur;
    c.pose = "idle";
    if (!t) return;
    const age = now - t.started;
    switch (t.k) {
      case "say":
        c.bubble = { text: t.text, until: now + t.ms / this.speed, tone: t.tone };
        if (t.tone === "up" && !c.faceUntil) (c.face = "happy"), (c.faceUntil = now + 900);
        if (t.tone === "down" && !c.faceUntil) (c.face = "alert"), (c.faceUntil = now + 900);
        c.cur = null;
        break;
      case "wait":
        if (age > t.ms / this.speed) c.cur = null;
        break;
      case "inspect":
        c.pose = "work";
        c.face = t.face ?? "work";
        c.faceUntil = now + 200;
        if (age > t.ms / this.speed) c.cur = null;
        break;
      case "point":
        c.pose = "point";
        if (age > t.ms / this.speed) c.cur = null;
        break;
      case "face":
        c.face = t.face;
        c.faceUntil = now + t.ms / this.speed;
        c.cur = null;
        break;
      case "do":
        t.fn();
        c.cur = null;
        this.status();
        break;
      case "walk": {
        const x0 = this.api.x(c.idx), x1 = this.api.x(c.idx + 1);
        const spacing = x0 !== null && x1 !== null ? Math.max(1, Math.abs(x1 - x0)) : 6;
        const dIdx = ((70 * (t.speed ?? 1) * this.speed) / spacing) * dt;
        const diff = t.to - c.idx;
        c.price = t.onPrice ?? null;
        if (Math.abs(diff) <= dIdx) {
          c.idx = t.to;
          if (t.line) t.line.progress = t.to;
          c.cur = null;
        } else {
          c.idx += Math.sign(diff) * dIdx;
          c.facing = diff > 0 ? 1 : -1;
          c.pose = "walk";
          if (!c.faceUntil) c.face = c.id === "chartist" ? "work" : "idle";
          if (t.line) t.line.progress = Math.max(t.line.progress, c.idx);
        }
        break;
      }
    }
  }

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const cv = this.canvas;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const g = this.ctx;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    g.imageSmoothingEnabled = false;
    if (!this.enabled || !this.n() || !this.reading) return;
    const C = this.api.colors();
    const col = (k: string) => (k === "up" ? C.up : k === "down" ? C.down : k === "warn" ? "#e8a317" : k === "info" ? C.accent : k);

    for (const c of Object.values(this.chars)) this.step(c, dt, now);

    // levels the Chartist has drawn
    for (const L of this.lines) {
      const xa = this.api.x(L.from), xb = this.api.x(L.progress), y = this.api.y(L.price);
      if (xa === null || xb === null || y === null) continue;
      const color = col(L.color);
      g.save();
      g.globalAlpha = 0.9 * Math.min(1, (now - L.born) / 400);
      g.strokeStyle = color;
      g.lineWidth = 1.5;
      g.setLineDash([6, 4]);
      g.beginPath();
      g.moveTo(Math.max(0, xa), Math.round(y) + 0.5);
      g.lineTo(Math.min(w, xb), Math.round(y) + 0.5);
      g.stroke();
      g.setLineDash([]);
      if (L.progress >= this.end() - 0.5) {
        g.font = "600 10.5px Inter, sans-serif";
        const tw = g.measureText(L.label).width;
        const lx = Math.min(w - tw - 14, xb + 6), ly = y - 9;
        g.fillStyle = color;
        g.fillRect(lx, ly, tw + 10, 18);
        g.fillStyle = "#fff";
        g.fillText(L.label, lx + 5, ly + 12.5);
      }
      g.restore();
    }
    // measuring rulers (fade out)
    this.rulers = this.rulers.filter((r) => now - r.born < 5000);
    for (const r of this.rulers) {
      const xa = this.api.x(r.a), xb = this.api.x(r.b), ya = this.api.y(r.pa), yb = this.api.y(r.pb);
      if (xa === null || xb === null || ya === null || yb === null) continue;
      const k = Math.min(1, (now - r.born) / 500), fade = Math.min(1, (5000 - (now - r.born)) / 600);
      g.save();
      g.globalAlpha = fade;
      g.strokeStyle = C.accent;
      g.lineWidth = 1.2;
      g.setLineDash([3, 3]);
      g.beginPath();
      g.moveTo(xa, ya);
      g.lineTo(xa + (xb - xa) * k, ya + (yb - ya) * k);
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = C.accent;
      g.fillRect(xa - 2, ya - 2, 4, 4);
      if (k >= 1) {
        g.fillRect(xb - 2, yb - 2, 4, 4);
        g.font = "600 10px Inter, sans-serif";
        g.fillText(r.label, (xa + xb) / 2 + 6, (ya + yb) / 2 - 4);
      }
      g.restore();
    }
    // pattern flags
    for (const m of this.marks) {
      const x = this.api.x(m.idx), y = this.api.y(m.price);
      if (x === null || y === null || x < -20 || x > w + 20) continue;
      const k = Math.min(1, (now - m.born) / 300);
      const color = m.dir === "bull" ? C.up : m.dir === "bear" ? C.down : C.muted;
      const top = y - 34 * k;
      g.fillStyle = C.text;
      g.fillRect(Math.round(x), Math.round(top), 2, Math.round(y - top));
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(x + 2, top);
      g.lineTo(x + 14, top + 4);
      g.lineTo(x + 2, top + 8);
      g.closePath();
      g.fill();
      g.font = "600 10px Inter, sans-serif";
      g.fillText(m.label, x + 17, top + 8);
    }
    // level-break stamps
    for (const s of this.stamps) {
      const x = this.api.x(s.idx), y = this.api.y(s.price);
      if (x === null || y === null) continue;
      const k = Math.min(1, (now - s.born) / 250);
      g.save();
      g.globalAlpha = k;
      g.font = `800 ${14 + (1 - k) * 12}px Inter, sans-serif`;
      g.fillStyle = col(s.color);
      g.textAlign = "center";
      g.fillText(s.text, x, y + 5);
      g.restore();
    }
    // trade coins caught by Flow
    this.coins = this.coins.filter((c) => now - c.born < c.dur);
    const fx = this.api.x(this.chars.flow.idx), fy = this.api.y(this.topAt(this.chars.flow.idx));
    for (const c of this.coins) {
      if (fx === null || fy === null) break;
      const p = (now - c.born) / c.dur;
      const startY = h - 30;
      const y = startY + (fy - 30 - startY) * Math.min(1, p * 1.4);
      const x = fx + Math.sin(p * 8 + c.born) * 6;
      const r = c.usd >= 5000 ? 6 : c.usd >= 1000 ? 4 : 3;
      g.save();
      g.globalAlpha = p > 0.75 ? (1 - p) * 4 : 1;
      g.fillStyle = c.side === "buy" ? C.up : C.down;
      g.fillRect(Math.round(x - r), Math.round(y - r), r * 2, r * 2);
      g.fillStyle = "rgba(255,255,255,0.75)";
      g.fillRect(Math.round(x - r + 1), Math.round(y - r + 1), 2, 2);
      if (p > 0.55) {
        g.font = "700 10px Inter, sans-serif";
        g.fillText(c.label, x + 8, fy - 36 - (p - 0.55) * 30);
      }
      g.restore();
    }
    // agents as live collaborator cursors
    for (const c of Object.values(this.chars)) {
      const x = this.api.x(c.idx);
      const yy = this.api.y(c.price !== null ? c.price : this.topAt(c.idx));
      if (x === null || yy === null) continue;
      // human-like micro drift so a cursor is never perfectly still
      const jx = Math.sin(now / 430 + c.id.length) * 1.4 + Math.sin(now / 170 + c.id.length * 2) * 0.5;
      const jy = Math.cos(now / 510 + c.id.length) * 1.2;
      const cx = Math.max(6, Math.min(w - 60, x + jx)), cy = yy - 6 + jy;
      this.drawCursor(g, c, cx, cy, now, C);
      if (c.bubble && c.bubble.until > now) this.bubble(g, cx + 16, cy + 30, c.bubble.text, c.bubble.tone ? col(c.bubble.tone) : AGENT[c.id].color, C, Math.min(1, (c.bubble.until - now) / 250), w);
    }
  };

  private drawCursor(g: CanvasRenderingContext2D, c: Char, x: number, y: number, now: number, C: ReturnType<CrewApi["colors"]>) {
    const col = AGENT[c.id].color;
    // click ripple while inspecting a candle
    if (c.pose === "work" || c.pose === "point") {
      const ph = ((now / 700) % 1);
      g.strokeStyle = rgba(col, 0.6 * (1 - ph));
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(x, y, 4 + ph * 14, 0, Math.PI * 2);
      g.stroke();
    }
    // pointer
    g.save();
    g.translate(x, y);
    const tilt = c.pose === "walk" ? (c.facing === 1 ? -0.08 : 0.08) : 0;
    g.rotate(tilt);
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(0, 17);
    g.lineTo(4.4, 13);
    g.lineTo(7.6, 20);
    g.lineTo(10.4, 18.8);
    g.lineTo(7.3, 12);
    g.lineTo(12.6, 12);
    g.closePath();
    g.shadowColor = "rgba(0,0,0,0.25)";
    g.shadowBlur = 4;
    g.shadowOffsetY = 1;
    g.fillStyle = col;
    g.fill();
    g.shadowColor = "transparent";
    g.strokeStyle = "#ffffff";
    g.lineWidth = 1.3;
    g.stroke();
    g.restore();
    // name tag with glyph, Figma-style
    g.font = "650 11px Inter, sans-serif";
    const name = AGENT[c.id].name;
    const status = c.pose === "walk" ? "" : c.pose === "work" ? " · reading" : c.face === "think" ? " · thinking" : "";
    const label = name + status;
    const tw = g.measureText(label).width;
    const bx = x + 12, by = y + 16, bw = tw + 30, bh = 20;
    g.beginPath();
    g.roundRect(bx, by, bw, bh, [3, 10, 10, 10]);
    g.fillStyle = col;
    g.fill();
    drawGlyph(g, c.id, bx + 11, by + bh / 2, 5.5, "#ffffff", now);
    g.fillStyle = "#ffffff";
    g.fillText(label, bx + 21, by + 14);
    void C;
  }

  private bubble(g: CanvasRenderingContext2D, x: number, y: number, text: string, accent: string, C: ReturnType<CrewApi["colors"]>, alpha: number, w: number) {
    g.save();
    g.globalAlpha = alpha;
    g.font = "600 11px Inter, sans-serif";
    const tw = Math.min(250, g.measureText(text).width);
    const bw = tw + 22, bh = 26;
    const bx = Math.max(4, Math.min(w - bw - 4, x)), by = y;
    g.shadowColor = C.dark ? "rgba(0,0,0,0.5)" : "rgba(15,23,42,0.14)";
    g.shadowBlur = 12;
    g.shadowOffsetY = 3;
    g.beginPath();
    g.roundRect(bx, by, bw, bh, 8);
    g.fillStyle = C.surface;
    g.fill();
    g.shadowColor = "transparent";
    g.strokeStyle = C.line;
    g.lineWidth = 1;
    g.stroke();
    g.fillStyle = accent;
    g.fillRect(bx, by + 5, 3, bh - 10);
    g.fillStyle = C.text;
    g.fillText(text, bx + 12, by + 17, 250);
    g.restore();
  }
}
