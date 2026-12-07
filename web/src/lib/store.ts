import { create } from "zustand";
import { keepName } from "./i18n";
import { friendlyError, type AgentId } from "./format";
import { broadcast, broadcastReplay } from "../pixel/hub";

export interface AgentEvent {
  seq: number;
  ts: number;
  runId: string | null;
  agent: AgentId | "system";
  type: string;
  text: string;
  data?: any;
  provider?: string;
  endpoint?: string;
  latencyMs?: number;
}

export type Page = "hq" | "token" | "missions" | "launches" | "record" | "treasury" | "settings" | "docs" | "legal";
export interface Route { page: Page; arg?: string }
export interface AgentStatus { state: "idle" | "working" | "done" | "error"; text: string; at: number; calls: number }
export type Theme = "light" | "dark";
export interface Prefs { crew: boolean; crewSpeed: number; defaultTf: "1m" | "5m" | "15m" | "1h" | "4h" | "1d"; overlays: boolean; chartMode: "area" | "candles"; buyAmount: number; confirmAbove: number }
const DEFAULT_PREFS: Prefs = { crew: true, crewSpeed: 1, defaultTf: "15m", overlays: true, chartMode: "candles", buyAmount: 25, confirmAbove: 50 };
const loadPrefs = (): Prefs => {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem("provenance-prefs") ?? "{}") };
  } catch {
    return DEFAULT_PREFS;
  }
};

export function parseHash(): Route {
  const h = location.hash.replace(/^#\/?/, "");
  const [p, ...rest] = h.split("/");
  const page = (["hq", "token", "missions", "launches", "record", "treasury", "settings", "docs", "legal"].includes(p) ? p : "hq") as Page;
  return { page, arg: rest.length ? decodeURIComponent(rest.join("/")) : undefined };
}
export function go(page: Page, arg?: string) {
  location.hash = `/${page}${arg ? "/" + encodeURIComponent(arg) : ""}`;
}

const initialTheme = (): Theme => {
  const saved = localStorage.getItem("provenance-theme");
  if (saved === "light" || saved === "dark") return saved;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
};

interface S {
  route: Route;
  setRoute: (r: Route) => void;
  theme: Theme;
  toggleTheme: () => void;
  setTheme: (t: Theme) => void;
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  events: AgentEvent[];
  agents: Record<string, AgentStatus>;
  runId: string | null;
  runInput: string | null;
  runStarted: number | null;
  signal: any | null;
  signalLoading: boolean;
  drawer: { kind: "source" | "evidence"; id: string; path?: string } | null;
  openSource: (id: string, path?: string) => void;
  openEvidence: (id: string) => void;
  closeDrawer: () => void;
  health: any | null;
  setHealth: (h: any) => void;
  market: any | null;
  setMarket: (m: any) => void;
  toast: string | null;
  notify: (t: string) => void;
  startRun: (input: string, runId: string) => void;
  loadSignal: (id: string, navigate?: boolean) => Promise<void>;
  wallet: string | null;
  setWallet: (w: string | null) => void;
  walletModal: boolean;
  setWalletModal: (v: boolean) => void;
  ingest: (e: AgentEvent, replay?: boolean) => void;
}

const idle = (): Record<string, AgentStatus> =>
  Object.fromEntries(["scout", "chartist", "sentinel", "flow", "narrative", "arbiter", "executor", "auditor"].map((a) => [a, { state: "idle", text: "", at: 0, calls: 0 } as AgentStatus]));

let toastTimer: any = null;
const runInputs = new Map<string, string>();

export const useStore = create<S>((set, get) => ({
  route: parseHash(),
  setRoute: (route) => set({ route }),
  theme: initialTheme(),
  toggleTheme: () => {
    const theme = get().theme === "dark" ? "light" : "dark";
    localStorage.setItem("provenance-theme", theme);
    document.documentElement.dataset.theme = theme;
    set({ theme });
  },
  setTheme: (theme) => {
    localStorage.setItem("provenance-theme", theme);
    document.documentElement.dataset.theme = theme;
    set({ theme });
  },
  prefs: loadPrefs(),
  setPrefs: (p) => {
    const prefs = { ...get().prefs, ...p };
    localStorage.setItem("provenance-prefs", JSON.stringify(prefs));
    set({ prefs });
  },
  events: [],
  agents: idle(),
  runId: null,
  runInput: null,
  runStarted: null,
  signal: null,
  signalLoading: false,
  drawer: null,
  openSource: (id, path) => set({ drawer: { kind: "source", id, path } }),
  openEvidence: (id) => set({ drawer: { kind: "evidence", id } }),
  closeDrawer: () => set({ drawer: null }),
  health: null,
  setHealth: (health) => set({ health }),
  market: null,
  setMarket: (market) => {
    for (const p of market?.trendingPools ?? []) keepName(p.baseSymbol, p.baseName);
    set({ market });
  },
  toast: null,
  notify: (toast) => {
    set({ toast });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => set({ toast: null }), 4200);
  },
  wallet: null,
  setWallet: (wallet) => set({ wallet }),
  walletModal: false,
  setWalletModal: (walletModal) => set({ walletModal }),
  startRun: (input, runId) => set({ runId, runInput: input, runStarted: Date.now(), signalLoading: true }),
  loadSignal: async (id, navigate = false) => {
    const r = await fetch(`/api/signals/${id}`);
    if (r.ok) {
      const s = await r.json();
      keepName(s.payload?.target?.symbol, s.payload?.target?.name);
      set({ signal: s.payload, signalLoading: false });
      if (navigate) go("token", s.payload.target.mint);
    } else set({ signalLoading: false });
  },
  ingest: (e, replay = false) => {
    const st = get();
    // any token the agents name is a proper name for the translator
    if (e.data?.symbol) keepName(e.data.symbol, e.data.name);
    if (e.data?.launch) keepName(e.data.launch.symbol, e.data.launch.name);
    if (e.data?.candidate) keepName(e.data.candidate.symbol, e.data.candidate.name);
    if (e.data?.best && typeof e.data.best === "object") keepName(e.data.best.symbol, e.data.best.name);
    const events = st.events.length > 600 ? [...st.events.slice(-500), e] : [...st.events, e];
    const patch: Partial<S> = { events };
    if (replay) {
      // history from before this page load: show it in the trace only
      if (e.agent === "system" && e.type === "status" && e.data?.state === "start" && e.runId) runInputs.set(e.runId, String(e.data.input ?? ""));
      // the Situation Room rebuilds its desk from recent history, quietly
      broadcastReplay(e);
      set(patch);
      return;
    }
    if (e.agent === "system" && e.type === "status" && e.data?.state === "start" && e.runId) runInputs.set(e.runId, String(e.data.input ?? ""));
    // patrol switched on or off (from any tab or a restart): reflect it right away
    if (e.agent === "system" && e.type === "status" && e.data?.state === "watch" && st.health) {
      patch.health = { ...st.health, watch: { ...st.health.watch, on: !!e.data.on, nextScan: e.data.on ? Date.now() : 0 } };
    }
    if (e.agent === "system" && e.type === "status" && e.data?.state === "start" && e.data?.origin === "user") {
      Object.assign(patch, { runId: e.runId, runInput: e.data.input, runStarted: e.ts, signalLoading: true, agents: idle() });
    }
    if (e.agent !== "system") {
      const prev = (patch.agents ?? st.agents)[e.agent] ?? { state: "idle", text: "", at: 0, calls: 0 };
      const next: AgentStatus = { ...prev, at: e.ts };
      if (e.type === "status" && e.data?.state === "working") next.state = "working";
      if (e.type === "handoff") next.state = "done";
      if (e.type === "error") next.state = "error";
      if (e.type === "call") next.calls = prev.calls + 1;
      else next.text = e.text;
      patch.agents = { ...(patch.agents ?? st.agents), [e.agent]: next };
    }
    const curRun = (patch.runId as string | undefined) ?? st.runId;
    const routeArg = (st.route.page === "token" ? st.route.arg : "")?.toLowerCase();
    const inputOfRun = e.runId ? runInputs.get(e.runId)?.toLowerCase() : undefined;
    if (e.type === "signal" && e.data?.signalId && (e.runId === curRun || (routeArg && (inputOfRun === routeArg || String(e.data.symbol ?? "").toLowerCase() === routeArg)))) void get().loadSignal(e.data.signalId);
    if (e.type === "error" && e.agent === "system" && e.runId === curRun) {
      patch.signalLoading = false;
      get().notify(e.text);
    }
    set(patch);
    broadcast(e);
  },
}));

document.documentElement.dataset.theme = useStore.getState().theme;
window.addEventListener("hashchange", () => useStore.getState().setRoute(parseHash()));

/** Anonymous id for this browser, so missions stay private to whoever asked. Not tied to any person. */
export const clientId = (() => {
  try {
    let id = localStorage.getItem("pv-client");
    if (!id || !/^[a-z0-9]{16,64}$/i.test(id)) {
      const b = new Uint8Array(16);
      crypto.getRandomValues(b);
      id = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
      localStorage.setItem("pv-client", id);
    }
    return id;
  } catch {
    return Math.random().toString(36).slice(2).padEnd(16, "0");
  }
})();

export function connectEvents() {
  let es: EventSource | null = null;
  let last = 0;
  let boot = "";
  let closed = false;
  const pageOpenedAt = Date.now();
  const open = () => {
    if (closed) return;
    es = new EventSource(`/api/events?since=${last}&boot=${boot}&client=${clientId}`);
    // the server restarted: its event numbers start again from 1, so stop filtering on the old ones
    es.addEventListener("hello", (m) => {
      const b = JSON.parse((m as MessageEvent).data).boot as string;
      if (b !== boot) {
        if (boot) last = 0;
        boot = b;
      }
    });
    es.addEventListener("agent", (m) => {
      const e = JSON.parse((m as MessageEvent).data) as AgentEvent;
      if (e.seq <= last) return;
      last = e.seq;
      useStore.getState().ingest(e, e.ts < pageOpenedAt - 1000);
    });
    es.onerror = () => {
      es?.close();
      setTimeout(open, 2000);
    };
  };
  open();
  return () => {
    closed = true;
    es?.close();
  };
}

/** Your own risk limits, saved in this browser and sent with every request. Nobody else is affected. */
export function loadRisk(): Record<string, number> | null {
  try {
    const v = JSON.parse(localStorage.getItem("pv-risk") ?? "null");
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}
export function saveRisk(r: Record<string, number> | null) {
  if (r) localStorage.setItem("pv-risk", JSON.stringify(r));
  else localStorage.removeItem("pv-risk");
}
function riskHeader(): Record<string, string> {
  const r = loadRisk();
  return r ? { "x-pv-risk": JSON.stringify(r) } : {};
}

/** The operator's key, kept for this tab only, unlocks the shared settings. */
function operatorHeader(): Record<string, string> {
  try {
    const k = sessionStorage.getItem("pv-operator");
    return k ? { "x-admin-token": k } : {};
  } catch {
    return {};
  }
}

export async function api<T = any>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, { ...init, headers: { "content-type": "application/json", "x-pv-client": clientId, ...riskHeader(), ...operatorHeader(), ...(init?.headers ?? {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(friendlyError(j?.error ?? j?.message ?? `HTTP ${r.status}`));
  return j as T;
}

/** Start an analysis and open the token page. */
export async function runAnalysis(query: string) {
  const st = useStore.getState();
  if (st.signalLoading && st.runInput?.toLowerCase() === query.toLowerCase()) return go("token", query);
  useStore.setState({ runInput: query, signalLoading: true, runStarted: Date.now() });
  go("token", query);
  try {
    const r = await api<{ ok: boolean; runId: string; error?: string }>("/api/analyze", { method: "POST", body: JSON.stringify({ query }) });
    if (r.ok) {
      if (!useStore.getState().runId || useStore.getState().runInput !== query) useStore.getState().startRun(query, r.runId);
    } else {
      useStore.setState({ signalLoading: false });
      useStore.getState().notify(friendlyError(r.error ?? "failed"));
    }
  } catch (e: any) {
    useStore.setState({ signalLoading: false });
    useStore.getState().notify(e.message);
  }
}
