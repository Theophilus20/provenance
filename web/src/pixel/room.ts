import { AGENT, drawGlyph, rgba, type AgentKey } from "./glyphs";
import { tr } from "../lib/i18n";
import { describeCall } from "../lib/format";

/**
 * Situation Room: a live, top-down view of the research process. Data sources sit
 * on the rim, the verdict dossier in the centre. Agents glide to the source they
 * query, threads trace data from source to agent to dossier, and real evidence
 * cards fly into the verdict. The picture that forms is the provenance graph.
 */

export interface RoomEvent { agent: string; type: string; text: string; data?: any; provider?: string; endpoint?: string; runId?: string | null; latencyMs?: number }

type DockId = "coingecko" | "feed" | "solana" | "jupiter" | "reasoning";
interface Dock { id: DockId; name: string; sub: string; color: string; side: "l" | "r"; fy: number; calls: number; lat: number[]; hit: number }
interface Agent { id: AgentKey; x: number; y: number; vx: number; vy: number; tx: number; ty: number; home: [number, number]; dock: DockId | null; until: number; state: "idle" | "working" | "done" | "error"; caption: string; captionAt: number; progress: number; calls: number; pulse: number; via: [number, number][] }
interface Thread { a: () => [number, number]; b: () => [number, number]; color: string; born: number; life: number; strong: boolean }
interface Card { label: string; value: string; color: string; x: number; y: number; born: number; dur: number; from: [number, number]; ok: boolean }

const DOCKS: Dock[] = [
  { id: "coingecko", name: "CoinGecko", sub: "markets · coins · insights", color: "#4caf50", side: "l", fy: 0.2, calls: 0, lat: [], hit: 0 },
  { id: "feed", name: "Live Market Feed", sub: "pools · trades · candles", color: "#16a34a", side: "l", fy: 0.5, calls: 0, lat: [], hit: 0 },
  { id: "solana", name: "Solana Node", sub: "token safety · holders", color: "#8b5cf6", side: "l", fy: 0.8, calls: 0, lat: [], hit: 0 },
  { id: "jupiter", name: "Jupiter", sub: "live trade prices · routes", color: "#0891b2", side: "r", fy: 0.32, calls: 0, lat: [], hit: 0 },
  { id: "reasoning", name: "Reasoning Core", sub: "memos · fact checks", color: "#d97706", side: "r", fy: 0.68, calls: 0, lat: [], hit: 0 },
];
const PROVIDER_DOCK: Record<string, DockId> = { coingecko: "coingecko", geckoterminal: "feed", "coingecko-ws": "feed", "solana-rpc": "solana", jupiter: "jupiter", openrouter: "reasoning", anthropic: "reasoning" };
const ORDER: AgentKey[] = ["scout", "chartist", "sentinel", "flow", "narrative", "executor", "auditor"];

/** What the room remembers between visits, so leaving the page never wipes the dossier or the agents' progress. */
const MEMORY: { dossier: any | null; agents: Record<string, Pick<Agent, "state" | "caption" | "captionAt" | "progress" | "calls">> } = { dossier: null, agents: {} };

export class SituationRoom {
  private g: CanvasRenderingContext2D;
  private raf = 0;
  private last = performance.now();
  private w = 0;
  private h = 0;
  private agents = {} as Record<AgentKey, Agent>;
  private threads: Thread[] = [];
  private cards: Card[] = [];
  private dossier = { title: "Standing by", name: "Give the agents a mission", image: null as HTMLImageElement | null, sub: "", verdict: "" as string, composite: null as number | null, confidence: null as number | null, evidence: [] as { label: string; value: string; color: string }[], count: 0, flash: 0, tone: "", stage: -1, runId: null as string | null, stampLabel: "" };
  private imgCache = new Map<string, HTMLImageElement>();
  private loadImage(url: string | null | undefined) {
    if (!url) return null;
    let img = this.imgCache.get(url);
    if (!img) {
      img = new Image();
      img.src = url;
      this.imgCache.set(url, img);
    }
    return img;
  }
  private hover: AgentKey | null = null;
  compact = false;
  private mobile = false;

  constructor(private canvas: HTMLCanvasElement) {
    this.g = canvas.getContext("2d")!;
    for (const id of [...ORDER, "arbiter"] as AgentKey[]) this.agents[id] = { id, x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0, home: [0, 0], dock: null, until: 0, state: "idle", caption: AGENT[id].role, captionAt: 0, progress: 0, calls: 0, pulse: 0, via: [] };
    if (MEMORY.dossier) this.dossier = { ...MEMORY.dossier, flash: 0 };
    for (const [id, m] of Object.entries(MEMORY.agents)) if (this.agents[id as AgentKey]) Object.assign(this.agents[id as AgentKey], m);
    canvas.addEventListener("mousemove", this.onMove);
    canvas.addEventListener("mouseleave", this.onLeave);
    this.raf = requestAnimationFrame(this.loop);
  }
  /** translate, then shorten to fit: long translations never spill out of their box */
  private fit(g: CanvasRenderingContext2D, text: string, max: number) {
    const full = tr(text);
    if (g.measureText(full).width <= max) return full;
    let t = full;
    while (t.length > 2 && g.measureText(t + "…").width > max) t = t.slice(0, -1);
    return t.trimEnd() + "…";
  }

  get hasMemory() {
    return !!MEMORY.dossier;
  }
  get standingBy() {
    return this.dossier.stage === -1;
  }
  /** Show the last filed verdict when the room opens fresh (first visit after a reload). */
  seed(s: { runId?: string; target: { symbol: string; name?: string; image?: string | null }; fusion: { verdict: string; composite: number; confidence: number }; evidence?: unknown[] }) {
    const v = s.fusion.verdict;
    this.dossier = {
      ...this.dossier,
      runId: s.runId ?? null,
      title: String(s.target.symbol).replace(/^\$/, "").toUpperCase().slice(0, 14),
      name: s.target.name ?? "",
      image: this.loadImage(s.target.image),
      verdict: v,
      composite: s.fusion.composite,
      confidence: s.fusion.confidence,
      count: s.evidence?.length ?? 0,
      tone: v === "ACTIONABLE" ? "up" : v === "REJECTED" ? "down" : "warn",
      stage: 3,
      flash: 0,
      stampLabel: "",
    };
  }
  /** Catch up on events that happened while the room was off screen, without replaying every animation. */
  catchUp(events: RoomEvent[]) {
    if (!events.length) return;
    for (const e of events) this.onEvent(e);
    this.settle();
  }
  private snapPending = false;
  /** Drop the motion left over from a burst of replayed events and put every agent where it belongs. */
  settle() {
    this.threads = this.threads.slice(-4);
    this.cards = [];
    this.dossier.flash = 0;
    // before the first layout there are no homes or dock positions yet: snap once the room has a size
    if (!this.w) {
      this.snapPending = true;
      return;
    }
    this.snapPending = false;
    for (const a of Object.values(this.agents)) {
      if (a.dock) {
        const dk = DOCKS.find((d) => d.id === a.dock);
        if (dk) [a.tx, a.ty] = this.dockAnchor(dk, 0);
      } else [a.tx, a.ty] = a.home;
      a.x = a.tx;
      a.y = a.ty;
      a.vx = a.vy = 0;
      a.via = [];
    }
  }
  destroy() {
    cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener("mousemove", this.onMove);
    this.canvas.removeEventListener("mouseleave", this.onLeave);
    // an empty desk is not worth remembering (and would block seeding the last verdict)
    if (this.dossier.stage !== -1) MEMORY.dossier = { ...this.dossier };
    MEMORY.agents = Object.fromEntries(Object.values(this.agents).map((a) => [a.id, { state: a.state, caption: a.caption, captionAt: a.captionAt, progress: a.progress, calls: a.calls }]));
  }

  // ── layout ──────────────────────────────────────────────────────────────
  private layout(w: number, h: number) {
    const first = !this.w;
    this.w = w;
    this.h = h;
    this.mobile = w < 640;
    if (this.mobile) {
      const cols = 4, gx = w / cols;
      ORDER.forEach((id, i) => {
        const row = Math.floor(i / cols), col = i % cols;
        const n = row === 0 ? cols : ORDER.length - cols;
        const hx = row === 0 ? gx * (col + 0.5) : (w / n) * (col + 0.5), hy = h - 150 + row * 86;
        const ag = this.agents[id];
        ag.home = [hx, hy];
        if (first || !ag.dock) (ag.tx = hx), (ag.ty = hy);
        if (first) (ag.x = hx), (ag.y = hy);
      });
      const ar = this.agents.arbiter;
      ar.home = [w - 34, this.dossierTop() - 6];
      ar.tx = ar.home[0];
      ar.ty = ar.home[1];
      if (first) (ar.x = ar.home[0]), (ar.y = ar.home[1]);
      return;
    }
    const cx = w / 2, cy = h / 2;
    const rx = Math.min(w * 0.27, 360), ry = h * 0.36;
    ORDER.forEach((id, i) => {
      const ang = Math.PI + (i / (ORDER.length - 1)) * Math.PI; // upper arc… then lower via alternating
      const a = (-Math.PI / 2) + ((i + 0.5) / ORDER.length) * Math.PI * 2;
      void ang;
      const hx = cx + Math.cos(a) * rx, hy = cy + Math.sin(a) * ry;
      const ag = this.agents[id];
      ag.home = [hx, hy];
      if (first || !ag.dock) {
        ag.tx = hx;
        ag.ty = hy;
        if (first) (ag.x = hx), (ag.y = hy);
      }
    });
    const ar = this.agents.arbiter;
    ar.home = [cx, cy - this.dossierSize().h / 2 - 26];
    ar.tx = ar.home[0];
    ar.ty = ar.home[1];
    if (first) (ar.x = ar.home[0]), (ar.y = ar.home[1]);
  }
  private dossierSize() {
    if (this.mobile) return { w: this.w - 32, h: 150 };
    return this.compact ? { w: 290, h: 150 } : { w: 340, h: 214 };
  }
  private dossierTop() {
    return 12 + 2 * 44 + 30;
  }
  private dockRect(d: Dock) {
    if (this.mobile) {
      const i = DOCKS.indexOf(d), cols = 3, gap = 8;
      const row = Math.floor(i / cols), col = i % cols;
      const n = row === 0 ? cols : DOCKS.length - cols;
      const dw = (this.w - 24 - gap * (n - 1)) / n;
      return { x: 12 + col * (dw + gap), y: 12 + row * 44, w: dw, h: 36 };
    }
    const dw = this.compact ? 170 : 196, dh = this.compact ? 54 : 64;
    const x = d.side === "l" ? 18 : this.w - dw - 18;
    return { x, y: d.fy * this.h - dh / 2, w: dw, h: dh };
  }
  private dockAnchor(d: Dock, slot = 0): [number, number] {
    const r = this.dockRect(d);
    if (this.mobile) return [r.x + r.w / 2 + slot * 22, r.y + r.h + 26];
    const off = 34 + slot * 26;
    return [d.side === "l" ? r.x + r.w + off : r.x - off, r.y + r.h / 2 + (slot % 2 ? 18 : -6)];
  }

  // ── events ──────────────────────────────────────────────────────────────
  onEvent(e: RoomEvent) {
    const now = performance.now();
    if (e.agent === "system") {
      if (e.type === "status" && (e.data?.state === "start" || e.data?.state === "scout-start" || e.data?.state === "radar-start")) {
        const input = String(e.data?.input ?? "");
        const isAddr = input.length > 24;
        this.dossier = {
          ...this.dossier,
          runId: e.runId ?? null,
          title: e.data?.state === "start" ? (isAddr ? `${input.slice(0, 4)}…${input.slice(-4)}` : input.toUpperCase().replace(/^\$/, "").slice(0, 14)) : e.data?.state === "radar-start" ? "Launch Radar" : "Scout patrol",
          name: e.data?.state === "start" ? (isAddr ? "Identifying the token" : "Finding the token") : e.data?.state === "radar-start" ? "Screening new launches" : "Sweeping Solana pools",
          image: null,
          verdict: "",
          composite: null,
          confidence: null,
          evidence: [],
          count: 0,
          tone: "",
          stage: 0,
          stampLabel: "",
        };
        this.threads = [];
        for (const a of Object.values(this.agents)) (a.state = "idle"), (a.calls = 0), (a.progress = 0);
      }
      if (e.type === "signal") {
        if (this.dossier.runId && e.runId !== this.dossier.runId) return;
        this.dossier.title = String(e.data?.symbol ?? this.dossier.title);
        this.dossier.verdict = e.data?.verdict ?? "";
        this.dossier.stampLabel = "";
        this.dossier.composite = Number(e.data?.composite ?? 0);
        this.dossier.confidence = Number(e.data?.confidence ?? 0);
        this.dossier.stage = 3;
        this.dossier.flash = 1;
        this.dossier.tone = this.dossier.verdict === "ACTIONABLE" ? "up" : this.dossier.verdict === "REJECTED" ? "down" : "warn";
      }
      return;
    }
    const a = this.agents[e.agent as AgentKey];
    if (!a) return;
    const say = (t: string) => {
      a.caption = t.replace(/^GET\s+/, "").replace(/[—–]/g, ",").replace(/\s+/g, " ");
      a.captionAt = now;
    };
    switch (e.type) {
      case "call": {
        const dk = DOCKS.find((d) => d.id === (PROVIDER_DOCK[e.provider ?? "coingecko"] ?? "coingecko"))!;
        dk.calls++;
        dk.hit = now;
        if (e.latencyMs !== undefined) {
          dk.lat.push(e.latencyMs);
          if (dk.lat.length > 24) dk.lat.shift();
        }
        a.calls++;
        a.state = "working";
        a.pulse = 1;
        const busy = Object.values(this.agents).filter((x) => x.dock === dk.id && x.id !== a.id).length;
        if (a.dock !== dk.id) {
          a.dock = dk.id;
          const [dx, dy] = this.dockAnchor(dk, busy);
          this.goTo(a, dx, dy);
        }
        a.until = now + 2200;
        const agentRef = a;
        this.threads.push({ a: () => { const r = this.dockRect(dk); return [dk.side === "l" ? r.x + r.w : r.x, r.y + r.h / 2]; }, b: () => [agentRef.x, agentRef.y], color: dk.color, born: now, life: 9000, strong: false });
        if (this.threads.length > 140) this.threads.splice(0, this.threads.length - 140);
        say(describeCall(e.endpoint, e.provider));
        if (this.dossier.stage === 0) this.dossier.stage = 1;
        break;
      }
      case "status":
        if (e.data?.state === "working") (a.state = "working"), (a.progress = 0.05);
        if (a.id === "arbiter" && e.data?.state === "working" && this.dossier.stage >= 0 && this.dossier.stage < 2) this.dossier.stage = 2;
        say(e.text);
        break;
      case "thought":
        say(e.text);
        a.pulse = 0.6;
        break;
      case "handoff": {
        a.state = "done";
        a.progress = 1;
        a.dock = null;
        this.goTo(a, a.home[0], a.home[1]);
        say(e.text);
        if (a.id === "scout" && e.data?.symbol && (!this.dossier.runId || e.runId === this.dossier.runId)) {
          this.dossier.title = String(e.data.symbol).replace(/^\$/, "").toUpperCase().slice(0, 14);
          this.dossier.name = String(e.data.name ?? "");
          this.dossier.image = this.loadImage(e.data.image);
          if (this.dossier.stage < 1) this.dossier.stage = 1;
        }
        if (a.id === "arbiter") break;
        const samples: { label: string; display: string }[] = e.data?.samples ?? [];
        const n = Number(e.data?.evidence ?? samples.length);
        if (this.dossier.runId && e.runId !== this.dossier.runId && !String(e.runId ?? "").startsWith(this.dossier.runId)) break;
        this.dossier.count += n;
        const from: [number, number] = [a.x, a.y];
        samples.slice(0, 4).forEach((s, i) => this.cards.push({ label: s.label, value: s.display, color: AGENT[a.id].color, x: from[0], y: from[1], born: now + i * 260, dur: 1500, from, ok: true }));
        const agentRef = a;
        this.threads.push({ a: () => [agentRef.x, agentRef.y], b: () => this.dossierCenter(), color: AGENT[a.id].color, born: now, life: 30000, strong: true });
        break;
      }
      case "verdict":
        say(e.text);
        // Launch Radar and Scout patrols end with a filed report, not a single token verdict
        if ((e.data?.kind === "radar-done" || e.data?.kind === "scout-done") && (!this.dossier.runId || e.runId === this.dossier.runId || String(e.runId ?? "").startsWith(this.dossier.runId))) {
          const p = e.data.best && typeof e.data.best === "object" ? e.data.best : e.data.pick;
          const radar = e.data.kind === "radar-done";
          const strong = radar ? !!e.data.strong : !!p;
          // the run's start may be older than the replayed history, so the finish names the run itself
          this.dossier.title = radar ? "Launch Radar" : "Scout patrol";
          this.dossier.runId = this.dossier.runId ?? e.runId ?? null;
          this.dossier.stage = 3;
          this.dossier.flash = 1;
          this.dossier.verdict = "FILED";
          this.dossier.stampLabel = p ? (radar ? `Grade ${p.grade}` : "Deep dive") : "Nothing yet";
          this.dossier.tone = strong ? "up" : "warn";
          this.dossier.name = p ? `${radar ? (strong ? "Best pick" : "Closest") : "Top pick"}: ${String(p.symbol).replace(/^\$/, "")}${radar ? `, ${p.score}/100` : ""}` : "No candidate strong enough this round";
          if (p?.image) this.dossier.image = this.loadImage(p.image);
          break;
        }
        if (a.id === "arbiter" && (!this.dossier.runId || e.runId === this.dossier.runId || String(e.runId ?? "").startsWith(this.dossier.runId))) {
          this.dossier.flash = 1;
          const v: string = e.data?.verdict ?? "";
          if (v) {
            this.dossier.verdict = v;
            this.dossier.tone = v === "ACTIONABLE" ? "up" : v === "REJECTED" ? "down" : "warn";
          }
        }
        break;
      case "metric":
        if (e.data?.kind === "scout-candidate" || e.data?.kind === "launch") {
          const c = e.data.candidate ?? e.data.launch;
          say(`${c.symbol}: ${c.decision}${c.grade ? `, grade ${c.grade}` : ""}`);
        }
        break;
      case "error":
        a.state = "error";
        say(e.text);
        break;
    }
  }

  private onMove = (ev: MouseEvent) => {
    const r = this.canvas.getBoundingClientRect();
    const mx = ev.clientX - r.left, my = ev.clientY - r.top;
    let best: AgentKey | null = null, bd = 30;
    for (const a of Object.values(this.agents)) {
      const d = Math.hypot(mx - a.x, my - a.y);
      if (d < bd) (bd = d), (best = a.id);
    }
    this.hover = best;
    this.canvas.style.cursor = best ? "pointer" : "default";
  };
  private onLeave = () => (this.hover = null);

  // ── frame ───────────────────────────────────────────────────────────────
  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const c = this.canvas, dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    if (w !== this.w || h !== this.h) this.layout(w, h);
    if (this.snapPending) this.settle();
    const g = this.g;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(document.documentElement);
    const V = (n: string) => css.getPropertyValue(n).trim();
    const C = { bg: V("--bg-2"), surface: V("--surface"), line: V("--line"), line2: V("--line-2"), text: V("--text"), text2: V("--text-2"), muted: V("--muted"), faint: V("--faint"), up: V("--up"), down: V("--down"), warn: V("--warn"), accent: V("--accent") };
    const dark = document.documentElement.dataset.theme === "dark";

    // physics: critically damped glide to targets, with gentle idle drift
    for (const a of Object.values(this.agents)) {
      if (a.dock && now > a.until) {
        a.dock = null;
        this.goTo(a, a.home[0], a.home[1]);
      }
      const drift = a.dock ? 0 : 3;
      if (a.via.length && Math.hypot(a.x - a.via[0][0], a.y - a.via[0][1]) < 28) a.via.shift();
      const gx = a.via.length ? a.via[0][0] : a.tx, gy = a.via.length ? a.via[0][1] : a.ty;
      const tx = gx + Math.sin(now / 1700 + a.home[0]) * drift, ty = gy + Math.cos(now / 1900 + a.home[1]) * drift;
      const k = 26, d = 2 * Math.sqrt(k);
      a.vx += (k * (tx - a.x) - d * a.vx) * dt;
      a.vy += (k * (ty - a.y) - d * a.vy) * dt;
      a.x += a.vx * dt;
      a.y += a.vy * dt;
      a.pulse = Math.max(0, a.pulse - dt * 1.6);
      if (a.state === "working") a.progress = Math.min(0.92, a.progress + dt * 0.05);
    }

    // background: dot grid
    g.clearRect(0, 0, w, h);
    g.fillStyle = C.bg;
    g.fillRect(0, 0, w, h);
    g.fillStyle = dark ? "rgba(255,255,255,0.05)" : "rgba(15,23,42,0.07)";
    for (let y = 12; y < h; y += 22) for (let x = 12; x < w; x += 22) g.fillRect(x, y, 1.2, 1.2);

    // threads (provenance web)
    this.threads = this.threads.filter((t) => now - t.born < t.life);
    for (const t of this.threads) {
      const [ax, ay] = t.a(), [bx, by] = t.b();
      const age = (now - t.born) / t.life;
      const alpha = (t.strong ? 0.55 : 0.32) * (1 - age) * Math.min(1, (now - t.born) / 250);
      const mx = (ax + bx) / 2, my = (ay + by) / 2 - Math.abs(bx - ax) * 0.12;
      g.strokeStyle = rgba(t.color, alpha);
      g.lineWidth = t.strong ? 1.8 : 1.1;
      g.beginPath();
      g.moveTo(ax, ay);
      g.quadraticCurveTo(mx, my, bx, by);
      g.stroke();
      // travelling spark
      const p = ((now - t.born) / 1200) % 1;
      if (age < 0.25) {
        const u = 1 - p;
        const sx = u * u * ax + 2 * u * p * mx + p * p * bx, sy = u * u * ay + 2 * u * p * my + p * p * by;
        g.fillStyle = rgba(t.color, 0.9 * (1 - age * 4));
        g.beginPath();
        g.arc(sx, sy, t.strong ? 2.6 : 2, 0, Math.PI * 2);
        g.fill();
      }
    }

    // docks
    for (const d of DOCKS) this.drawDock(g, d, now, C, dark);
    // dossier
    this.drawDossier(g, now, dt, C, dark);
    // evidence cards in flight
    this.cards = this.cards.filter((cd) => now - cd.born < cd.dur);
    for (const cd of this.cards) {
      const p = (now - cd.born) / cd.dur;
      if (p < 0) continue;
      const e = 1 - Math.pow(1 - Math.min(1, p / 0.85), 3);
      const [tx2, ty2] = this.dossierCenter();
      const x = cd.from[0] + (tx2 - cd.from[0]) * e, y = cd.from[1] + (ty2 - cd.from[1]) * e - Math.sin(e * Math.PI) * 30;
      const alpha = p > 0.85 ? (1 - p) / 0.15 : 1;
      g.save();
      g.globalAlpha = alpha;
      g.font = "600 11px Inter, sans-serif";
      const lw = g.measureText(cd.label).width;
      g.font = "700 12px Inter, sans-serif";
      const vw = g.measureText(cd.value).width;
      const bw = Math.max(lw, vw) + 20, bh = 38;
      this.rr(g, x - bw / 2, y - bh / 2, bw, bh, 9);
      g.fillStyle = C.surface;
      g.fill();
      g.strokeStyle = rgba(cd.color, 0.8);
      g.lineWidth = 1.2;
      g.stroke();
      g.fillStyle = C.muted;
      g.font = "600 11px Inter, sans-serif";
      g.fillText(cd.label, x - bw / 2 + 10, y - 3);
      g.fillStyle = C.text;
      g.font = "700 12px Inter, sans-serif";
      g.fillText(cd.value, x - bw / 2 + 10, y + 12);
      g.restore();
      if (p > 0.8 && !cd.ok === false) {
        cd.ok = false;
        this.dossier.evidence.unshift({ label: cd.label, value: cd.value, color: cd.color });
        this.dossier.evidence = this.dossier.evidence.slice(0, 4);
      }
    }
    // agents
    for (const a of Object.values(this.agents)) this.drawAgent(g, a, now, C, dark);
    if (this.hover) this.drawTip(g, this.agents[this.hover], C);
  };

  private drawDock(g: CanvasRenderingContext2D, d: Dock, now: number, C: any, dark: boolean) {
    const r = this.dockRect(d);
    const hot = Math.max(0, 1 - (now - d.hit) / 700);
    this.rr(g, r.x, r.y, r.w, r.h, 12);
    g.fillStyle = C.surface;
    g.fill();
    g.strokeStyle = hot > 0 ? rgba(d.color, 0.35 + hot * 0.6) : C.line2;
    g.lineWidth = hot > 0 ? 1.6 : 1;
    g.stroke();
    if (hot > 0) {
      g.save();
      g.shadowColor = rgba(d.color, 0.5 * hot);
      g.shadowBlur = 18 * hot;
      this.rr(g, r.x, r.y, r.w, r.h, 12);
      g.strokeStyle = rgba(d.color, 0.4 * hot);
      g.stroke();
      g.restore();
    }
    // status dot
    g.fillStyle = d.color;
    g.beginPath();
    g.arc(r.x + (this.mobile ? 12 : 16), r.y + 18, 4 + hot * 1.5, 0, Math.PI * 2);
    g.fill();
    if (this.mobile) {
      g.fillStyle = C.text;
      g.font = "650 11px Inter, sans-serif";
      let nm = tr(d.name);
      while (g.measureText(nm).width > r.w - 34 && nm.length > 4) nm = nm.slice(0, -1);
      g.fillText(nm, r.x + 24, r.y + 16);
      g.fillStyle = C.faint;
      g.font = "500 10px Inter, sans-serif";
      g.fillText(`${d.calls} checks`, r.x + 24, r.y + 29);
      return;
    }
    g.fillStyle = C.text;
    g.font = `650 ${this.compact ? 12 : 13}px Inter, sans-serif`;
    g.fillText(this.fit(g, d.name, r.w - 40), r.x + 28, r.y + 22);
    g.fillStyle = C.muted;
    g.font = `500 ${this.compact ? 10.5 : 11}px Inter, sans-serif`;
    if (!this.compact) g.fillText(this.fit(g, d.sub, r.w - 28), r.x + 14, r.y + 41);
    g.fillStyle = C.faint;
    g.fillText(this.fit(g, `${d.calls} check${d.calls === 1 ? "" : "s"}`, r.w - 90), r.x + 14, r.y + r.h - 9);
    // activity sparkline
    if (d.lat.length > 2) {
      const max = Math.max(...d.lat, 1);
      const sx = r.x + r.w - 62, sy = r.y + r.h - 12;
      g.strokeStyle = rgba(d.color, 0.8);
      g.lineWidth = 1.2;
      g.beginPath();
      d.lat.forEach((v, i) => {
        const x = sx + (i / (d.lat.length - 1)) * 50, y = sy - (v / max) * 16;
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      });
      g.stroke();
    }
    void dark;
  }

  private drawDossier(g: CanvasRenderingContext2D, now: number, dt: number, C: any, dark: boolean) {
    const D = this.dossier;
    D.flash = Math.max(0, D.flash - dt * 0.6);
    const { w: dw, h: dh } = this.dossierSize();
    const x = this.w / 2 - dw / 2, y = this.mobile ? this.dossierTop() + 14 : this.h / 2 - dh / 2;
    const tone = D.tone === "up" ? C.up : D.tone === "down" ? C.down : D.tone === "warn" ? C.warn : C.accent;
    const toneHex = this.hex(tone);
    const working = D.stage >= 0 && D.stage < 3;
    const small = this.compact || this.mobile;
    const pad = small ? 14 : 18;

    // card
    g.save();
    g.shadowColor = dark ? "rgba(0,0,0,0.55)" : "rgba(15,23,42,0.13)";
    g.shadowBlur = 30;
    g.shadowOffsetY = 8;
    this.rr(g, x, y, dw, dh, 18);
    g.fillStyle = C.surface;
    g.fill();
    g.restore();
    // soft tinted wash at the top
    g.save();
    this.rr(g, x, y, dw, dh, 18);
    g.clip();
    const wash = g.createLinearGradient(0, y, 0, y + dh * 0.6);
    wash.addColorStop(0, rgba(toneHex, D.stage >= 0 ? (dark ? 0.16 : 0.09) : 0.04));
    wash.addColorStop(1, rgba(toneHex, 0));
    g.fillStyle = wash;
    g.fillRect(x, y, dw, dh);
    g.restore();
    // border: travelling dashes while agents work, solid verdict colour after
    this.rr(g, x + 0.5, y + 0.5, dw - 1, dh - 1, 18);
    if (working) {
      g.setLineDash([10, 8]);
      g.lineDashOffset = -now / 35;
      g.strokeStyle = rgba(toneHex, 0.55);
      g.lineWidth = 1.5;
      g.stroke();
      g.setLineDash([]);
    } else {
      g.strokeStyle = D.verdict ? rgba(toneHex, 0.55 + D.flash * 0.45) : C.line2;
      g.lineWidth = D.verdict ? 1.6 + D.flash * 1.4 : 1;
      g.stroke();
    }

    // header: eyebrow + evidence pill
    g.fillStyle = C.muted;
    g.font = "700 10.5px Inter, sans-serif";
    (g as any).letterSpacing = "1.2px";
    g.fillText(tr("Verdict").toLocaleUpperCase(), x + pad, y + pad + 10);
    (g as any).letterSpacing = "0px";
    g.font = "650 11px Inter, sans-serif";
    // a verdict restored from history has no live evidence count: call it the last verdict instead
    const pill = D.stage === 3 && !D.count ? "last verdict" : `${D.count} evidence`;
    const pw = g.measureText(pill).width + 18;
    this.rr(g, x + dw - pad - pw, y + pad - 2, pw, 20, 10);
    g.fillStyle = dark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.05)";
    g.fill();
    g.fillStyle = D.count ? C.text : C.faint;
    g.fillText(pill, x + dw - pad - pw + 9, y + pad + 12);

    // token row: avatar, symbol, name
    const av = small ? 15 : 19;
    const ax = x + pad + av, ay = y + pad + (small ? 40 : 50);
    g.save();
    g.beginPath();
    g.arc(ax, ay, av, 0, Math.PI * 2);
    g.closePath();
    if (D.image && D.image.complete && D.image.naturalWidth) {
      g.clip();
      g.drawImage(D.image, ax - av, ay - av, av * 2, av * 2);
    } else {
      g.fillStyle = rgba(toneHex, 0.14);
      g.fill();
      g.fillStyle = tone;
      g.font = `750 ${small ? 13 : 15}px Inter, sans-serif`;
      g.textAlign = "center";
      g.fillText((D.title[0] ?? "P").toUpperCase(), ax, ay + 5);
      g.textAlign = "left";
    }
    g.restore();
    const tx = ax + av + 12;
    g.fillStyle = C.text;
    g.font = `780 ${small ? 17 : 22}px Inter, sans-serif`;
    g.fillText(D.title.slice(0, 14), tx, ay - (small ? 1 : 2));
    g.fillStyle = C.muted;
    g.font = `500 ${small ? 11 : 12.5}px Inter, sans-serif`;
    const fullName = tr(D.name);
    let nm = fullName;
    while (nm.length > 4 && g.measureText(nm).width > dw - (tx - x) - (D.verdict ? 120 : 60)) nm = nm.slice(0, -1);
    g.fillText(nm !== fullName ? nm.trimEnd() + "…" : nm, tx, ay + (small ? 14 : 17));

    // right side of the token row: spinner while working, verdict stamp when filed
    const rx = x + dw - pad;
    if (D.verdict) {
      const label = D.stampLabel || (D.verdict === "ACTIONABLE" ? "Actionable" : D.verdict === "REJECTED" ? "Rejected" : "Watch");
      g.font = "750 12px Inter, sans-serif";
      const lw = g.measureText(label).width + 22;
      g.save();
      g.translate(rx - lw / 2, ay - 2);
      g.rotate(-0.06);
      const sc = 1 + D.flash * 0.35;
      g.scale(sc, sc);
      this.rr(g, -lw / 2, -13, lw, 26, 8);
      g.fillStyle = rgba(toneHex, 0.12);
      g.fill();
      g.strokeStyle = tone;
      g.lineWidth = 1.8;
      g.stroke();
      g.fillStyle = tone;
      g.textAlign = "center";
      g.fillText(label, 0, 4.5);
      g.restore();
      g.textAlign = "left";
    } else if (working) {
      const cx = rx - 10, cy = ay - 2;
      g.strokeStyle = rgba(toneHex, 0.18);
      g.lineWidth = 2.5;
      g.beginPath();
      g.arc(cx, cy, 9, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = tone;
      g.beginPath();
      const st = (now / 260) % (Math.PI * 2);
      g.arc(cx, cy, 9, st, st + Math.PI * 0.9);
      g.stroke();
    }

    // progress track: Dispatched, Gathering, Weighing, Filed
    const steps = ["Dispatched", "Gathering", "Weighing", "Filed"];
    const trackY = y + (small ? (this.mobile ? 102 : 96) : 118);
    const x0 = x + pad + 6, x1 = x + dw - pad - 6;
    g.strokeStyle = dark ? "rgba(255,255,255,0.09)" : "rgba(15,23,42,0.09)";
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x0, trackY);
    g.lineTo(x1, trackY);
    g.stroke();
    if (D.stage > 0) {
      g.strokeStyle = tone;
      g.beginPath();
      g.moveTo(x0, trackY);
      g.lineTo(x0 + ((x1 - x0) * Math.min(3, D.stage)) / 3, trackY);
      g.stroke();
    }
    // labels sit under evenly spaced nodes: the ends are edge aligned, the middles centered. Pick the
    // largest font at which no two neighbours overlap; only if even the smallest is too wide, shorten.
    const seg = (x1 - x0) / 3;
    const names = steps.map((l) => tr(l));
    let fs = this.mobile ? 10 : 11;
    const widths = () => names.map((n, i) => ((g.font = `${D.stage === i && working ? 650 : 500} ${fs}px Inter, sans-serif`), g.measureText(n).width));
    const fitsAt = () => {
      const w = widths();
      // gap needed between neighbours: left end full + half of the next, halves in the middle, half + right end full
      return w[0] + w[1] / 2 + 6 <= seg + 4 && w[1] / 2 + w[2] / 2 + 6 <= seg && w[2] / 2 + w[3] + 6 <= seg + 4;
    };
    while (!fitsAt() && fs > 8.5) fs -= 0.5;
    const maxW = [seg * 0.46, seg * 0.9, seg * 0.9, seg * 0.46];
    const allFit = fitsAt();
    steps.forEach((label, i) => {
      const sx = x0 + ((x1 - x0) * i) / 3;
      const done = D.stage >= i, current = D.stage === i && working;
      if (current) {
        g.fillStyle = rgba(toneHex, 0.2 + Math.sin(now / 220) * 0.08);
        g.beginPath();
        g.arc(sx, trackY, 9, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = done ? tone : C.surface;
      g.strokeStyle = done ? tone : C.line2;
      g.lineWidth = 2;
      g.beginPath();
      g.arc(sx, trackY, 4.5, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      if (!this.compact) {
        g.fillStyle = done ? C.text2 : C.faint;
        g.font = `${current ? 650 : 500} ${fs}px Inter, sans-serif`;
        g.textAlign = i === 0 ? "left" : i === 3 ? "right" : "center";
        const text = allFit ? names[i] : this.fit(g, label, maxW[i]);
        g.fillText(text, i === 0 ? sx - 4 : i === 3 ? sx + 4 : sx, trackY + 20);
        g.textAlign = "left";
      }
    });

    // bottom: score + confidence once filed, otherwise the latest evidence
    if (this.mobile) return;
    const by = y + dh - pad - (this.compact ? 4 : 10);
    if (D.composite !== null) {
      const half = (dw - pad * 2 - 16) / 2;
      const bar = (bx: number, label: string, value: string, frac: number, color: string, diverging: boolean) => {
        g.fillStyle = C.muted;
        g.font = "600 11px Inter, sans-serif";
        g.fillText(label, bx, by - 10);
        g.textAlign = "right";
        g.fillStyle = C.text;
        g.font = "750 12px Inter, sans-serif";
        g.fillText(value, bx + half, by - 10);
        g.textAlign = "left";
        this.rr(g, bx, by - 2, half, 6, 3);
        g.fillStyle = dark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.07)";
        g.fill();
        g.fillStyle = color;
        if (diverging) {
          const mid = bx + half / 2, w2 = (half / 2) * Math.min(1, Math.abs(frac));
          this.rr(g, frac >= 0 ? mid : mid - w2, by - 2, Math.max(2, w2), 6, 3);
        } else this.rr(g, bx, by - 2, Math.max(2, half * Math.min(1, frac)), 6, 3);
        g.fill();
      };
      const comp = D.composite;
      bar(x + pad, "Score", `${comp >= 0 ? "+" : ""}${comp.toFixed(2)}`, comp, comp >= 0 ? C.up : C.down, true);
      bar(x + pad + half + 16, "Confidence", `${Math.round((D.confidence ?? 0) * 100)}%`, D.confidence ?? 0, C.accent, false);
    } else if (!this.compact) {
      const e = D.evidence[0];
      if (e) {
        g.fillStyle = e.color;
        this.rr(g, x + pad, by - 13, 3, 16, 1.5);
        g.fill();
        g.fillStyle = C.muted;
        g.font = "500 12px Inter, sans-serif";
        const fullLbl = tr(e.label);
        let lbl = fullLbl;
        while (lbl.length > 4 && g.measureText(lbl).width > dw - pad * 2 - 110) lbl = lbl.slice(0, -1);
        g.fillText(lbl !== fullLbl ? lbl.trimEnd() + "…" : lbl, x + pad + 12, by);
        g.textAlign = "right";
        g.fillStyle = C.text;
        g.font = "750 13px Inter, sans-serif";
        g.fillText(e.value.slice(0, 14), x + dw - pad, by);
        g.textAlign = "left";
      } else {
        g.fillStyle = C.faint;
        g.font = "500 12px Inter, sans-serif";
        g.fillText(D.stage < 0 ? "Dispatch a mission and evidence will land here." : D.stampLabel ? (D.title === "Launch Radar" ? "Every pick is graded on the Launch Radar page." : "Every candidate is listed on the Missions page.") : "Evidence lands here as agents hand off.", x + pad, by);
      }
    }
  }

  private drawAgent(g: CanvasRenderingContext2D, a: Agent, now: number, C: any, dark: boolean) {
    const col = AGENT[a.id].color;
    const R = this.mobile ? 15 : this.compact ? 15 : a.id === "arbiter" ? 20 : 18;
    // halo when working
    if (a.state === "working" || a.pulse > 0) {
      g.fillStyle = rgba(col, 0.12 + a.pulse * 0.18);
      g.beginPath();
      g.arc(a.x, a.y, R + 8 + Math.sin(now / 250) * 2, 0, Math.PI * 2);
      g.fill();
    }
    g.save();
    g.shadowColor = dark ? "rgba(0,0,0,0.55)" : "rgba(15,23,42,0.18)";
    g.shadowBlur = 10;
    g.shadowOffsetY = 3;
    g.fillStyle = C.surface;
    g.beginPath();
    g.arc(a.x, a.y, R, 0, Math.PI * 2);
    g.fill();
    g.restore();
    // ring track + progress
    g.strokeStyle = rgba(col, 0.25);
    g.lineWidth = 2.5;
    g.beginPath();
    g.arc(a.x, a.y, R, 0, Math.PI * 2);
    g.stroke();
    if (a.progress > 0) {
      g.strokeStyle = a.state === "error" ? C.down : col;
      g.beginPath();
      g.arc(a.x, a.y, R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * a.progress);
      g.stroke();
    }
    drawGlyph(g, a.id, a.x, a.y, R * 0.52, col, now);
    // name + caption
    g.textAlign = "center";
    g.fillStyle = C.text;
    g.font = `650 ${this.compact ? 11.5 : 12.5}px Inter, sans-serif`;
    let above = a.id === "arbiter" && !this.mobile;
    if (!above && !this.mobile) {
      const { w: dw0, h: dh0 } = this.dossierSize();
      const [dcx, dcy] = this.dossierCenter();
      const top = dcy - dh0 / 2, left = dcx - dw0 / 2 - 90, right = dcx + dw0 / 2 + 90;
      // the label block under this agent would land on the desk
      if (a.x > left && a.x < right && a.y + R + 36 > top - 4 && a.y < top) above = true;
    }
    if (this.mobile && a.id === "arbiter") {
      g.textAlign = "right";
      g.fillText(AGENT[a.id].name, a.x - R - 8, a.y + 4);
      g.textAlign = "center";
    } else g.fillText(AGENT[a.id].name, a.x, above ? a.y - R - 22 : a.y + R + 16);
    if ((!this.compact && !this.mobile) || this.hover === a.id) {
      const fresh = now - a.captionAt < 6000;
      g.fillStyle = fresh ? C.text2 : C.faint;
      g.font = "500 11px Inter, sans-serif";
      const cap = this.fit(g, a.caption, 170);
      g.fillText(cap, a.x, above ? a.y - R - 8 : a.y + R + 31);
    }
    g.textAlign = "left";
  }

  private drawTip(g: CanvasRenderingContext2D, a: Agent, C: any) {
    const lines = [AGENT[a.id].name, AGENT[a.id].role, `${a.calls} data calls · ${a.state}`];
    g.font = "600 12px Inter, sans-serif";
    const bw = Math.max(...lines.map((l) => g.measureText(l).width)) + 24, bh = 64;
    const x = Math.min(this.w - bw - 8, a.x + 26), y = Math.max(8, a.y - bh - 10);
    this.rr(g, x, y, bw, bh, 10);
    g.fillStyle = C.surface;
    g.fill();
    g.strokeStyle = AGENT[a.id].color;
    g.stroke();
    g.fillStyle = AGENT[a.id].color;
    g.fillText(lines[0], x + 12, y + 20);
    g.fillStyle = C.text2;
    g.font = "500 11.5px Inter, sans-serif";
    g.fillText(lines[1], x + 12, y + 38);
    g.fillStyle = C.muted;
    g.fillText(lines[2], x + 12, y + 54);
  }

  /** Send an agent somewhere, walking around the dossier instead of over it. */
  private goTo(a: Agent, tx: number, ty: number) {
    a.tx = tx;
    a.ty = ty;
    a.via = [];
    const { w: dw, h: dh } = this.dossierSize();
    const [cx, cy] = this.dossierCenter();
    const m = 34;
    const L = cx - dw / 2 - m, R = cx + dw / 2 + m, T = cy - dh / 2 - m, B = cy + dh / 2 + m;
    // sample the straight path; if it enters the padded dossier box, detour above or below it
    for (let i = 1; i < 20; i++) {
      const k = i / 20, px = a.x + (tx - a.x) * k, py = a.y + (ty - a.y) * k;
      if (px > L && px < R && py > T && py < B) {
        // go round the side the agent is already on: corner nearest the agent, then corner nearest the target
        const above = (a.y + ty) / 2 < cy;
        const yy = above ? T - 6 : B + 6;
        const cornerA = a.x < cx ? L : R, cornerB = tx < cx ? L : R;
        a.via = cornerA === cornerB ? [[cornerA, yy]] : [[cornerA, yy], [cornerB, yy]];
        return;
      }
    }
  }

  private dossierCenter(): [number, number] {
    const { h: dh } = this.dossierSize();
    return this.mobile ? [this.w / 2, this.dossierTop() + 14 + dh / 2] : [this.w / 2, this.h / 2];
  }

  private rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    g.beginPath();
    g.roundRect(x, y, w, h, r);
  }
  private hex(c: string) {
    if (c.startsWith("#")) return c.length === 4 ? "#" + [...c.slice(1)].map((x) => x + x).join("") : c;
    return "#888888";
  }
}
