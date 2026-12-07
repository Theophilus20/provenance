import WebSocket from "ws";
import { EventEmitter } from "node:events";
import { config, PLAN_RANK } from "../config.ts";
import { CG } from "./endpoints.ts";
import { backlogMs } from "./client.ts";
import { bus } from "../bus.ts";

/**
 * Real time market data hub.
 * Primary path: CoinGecko WebSocket (wss://stream.coingecko.com/v1), ActionCable protocol,
 * channels G1 OnchainSimpleTokenPrice, G2 OnchainTrade, G3 OnchainOHLCV, G5 OnchainPoolStats, C1 CGSimplePrice.
 * Fallback path (no paid key): REST polling of pool OHLCV + trades, normalised to the same events.
 */

export interface Candle { pool: string; interval: string; t: number; o: number; h: number; l: number; c: number; v: number; via: "ws" | "rest" }
export interface Trade { pool: string; tx: string; from: string | null; side: "buy" | "sell"; tokenAmount: number | null; usd: number | null; priceUsd: number | null; t: number; via: "ws" | "rest" }
export interface PoolStats { pool: string; windows: Record<string, { b: number; s: number; by: number; sl: number; bvo: number; svo: number }>; t: number; via: "ws" }
export interface TokenTick { token: string; p: number | null; pp: number | null; m: number | null; v: number | null; r: number | null; tr: number | null; pa: string | null; t: number; via: "ws" | "rest" }

export const live = new EventEmitter();
live.setMaxListeners(500);

const WS_URL = "wss://stream.coingecko.com/v1";
const wsEnabled = Boolean(config.coingecko.proKey && PLAN_RANK[config.coingecko.plan] >= PLAN_RANK.basic);

type Channel = "OnchainTrade" | "OnchainOHLCV" | "OnchainPoolStats" | "OnchainSimpleTokenPrice" | "CGSimplePrice";
const ident = (channel: Channel) => JSON.stringify({ channel });

const poolRefs = new Map<string, number>(); // pool -> refcount
const tokenRefs = new Map<string, number>();
const ohlcvIntervals = new Set<string>(["1m"]);

export const streamState = {
  mode: wsEnabled ? "websocket" : "rest-poll",
  connected: false,
  messages: 0,
  lastMessageAt: 0,
  reconnects: 0,
  subscribedChannels: new Set<Channel>(),
  error: null as string | null,
};

let ws: WebSocket | null = null;
let backoff = 1000;

function send(obj: unknown) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
}

function subscribeChannel(ch: Channel) {
  send({ command: "subscribe", identifier: ident(ch) });
}

function setPools(ch: Channel, pools: string[], action: "set_pools" | "unset_pools", extra: Record<string, string> = {}) {
  if (!pools.length) return;
  send({
    command: "message",
    identifier: ident(ch),
    data: JSON.stringify({ "network_id:pool_addresses": pools.map((p) => `solana:${p}`), ...extra, action }),
  });
}

function setTokens(tokens: string[], action: "set_tokens" | "unset_tokens") {
  if (!tokens.length) return;
  send({ command: "message", identifier: ident("OnchainSimpleTokenPrice"), data: JSON.stringify({ "network_id:token_addresses": tokens.map((t) => `solana:${t}`), action }) });
}

function resubscribeAll() {
  const pools = [...poolRefs.keys()];
  const tokens = [...tokenRefs.keys()];
  setPools("OnchainTrade", pools, "set_pools");
  setPools("OnchainPoolStats", pools, "set_pools");
  for (const iv of ohlcvIntervals) setPools("OnchainOHLCV", pools, "set_pools", { interval: iv, token: "base" });
  setTokens(tokens, "set_tokens");
}

function connect() {
  if (!wsEnabled) return;
  ws = new WebSocket(`${WS_URL}?x_cg_pro_api_key=${encodeURIComponent(config.coingecko.proKey)}`);
  ws.on("open", () => {
    streamState.connected = true;
    streamState.error = null;
    backoff = 1000;
    for (const ch of ["OnchainTrade", "OnchainOHLCV", "OnchainPoolStats", "OnchainSimpleTokenPrice"] as Channel[]) subscribeChannel(ch);
    bus.emitEvent({ agent: "system", type: "status", runId: null, text: "CoinGecko WebSocket connected", provider: "coingecko-ws" });
  });
  ws.on("message", (raw) => {
    streamState.messages++;
    streamState.lastMessageAt = Date.now();
    let m: any;
    try {
      m = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (m.type === "ping" || m.type === "welcome") return;
    if (m.type === "confirm_subscription") {
      try {
        const ch = JSON.parse(m.identifier).channel as Channel;
        streamState.subscribedChannels.add(ch);
        if (streamState.subscribedChannels.size >= 4) resubscribeAll();
      } catch {}
      return;
    }
    const msg = m.message ?? m; // ActionCable wraps payloads in {identifier, message}
    const c = msg?.c ?? msg?.ch;
    if (!c) return;
    reportLive(c, msg);
    if (c === "G2") {
      const t: Trade = { pool: msg.pa, tx: msg.tx, from: msg.txf ?? null, side: msg.ty === "b" ? "buy" : "sell", tokenAmount: msg.to ?? null, usd: msg.vo ?? null, priceUsd: msg.pu ?? null, t: msg.t, via: "ws" };
      live.emit(`trade:${t.pool}`, t);
    } else if (c === "G3") {
      const k: Candle = { pool: msg.pa, interval: msg.i, t: msg.t, o: msg.o, h: msg.h, l: msg.l, c: msg.c, v: msg.v, via: "ws" };
      live.emit(`candle:${k.pool}`, k);
    } else if (c === "G5") {
      const windows: PoolStats["windows"] = {};
      for (const w of ["m5", "m15", "m30", "h1", "h6", "h24"]) if (msg[w]) windows[w] = msg[w];
      live.emit(`stats:${msg.pa}`, { pool: msg.pa, windows, t: msg.t, via: "ws" } satisfies PoolStats);
    } else if (c === "G1") {
      const tk: TokenTick = { token: msg.ta, p: msg.p, pp: msg.pp, m: msg.m, v: msg.v, r: msg.r, tr: msg.tr, pa: msg.pa, t: msg.t, via: "ws" };
      live.emit(`price:${tk.token}`, tk);
    }
  });
  ws.on("close", () => {
    streamState.connected = false;
    streamState.subscribedChannels.clear();
    streamState.reconnects++;
    setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, 30_000);
  });
  ws.on("error", (e) => {
    streamState.error = e.message;
  });
}

const lastLiveReport = new Map<string, number>();
const LIVE_KIND: Record<string, { endpoint: string; agent: "flow" | "chartist" | "executor"; text: (m: any) => string }> = {
  G2: { endpoint: "stream:trades", agent: "flow", text: (m) => `live ${m.ty === "b" ? "buy" : "sell"}${m.vo ? ` $${Math.round(Number(m.vo)).toLocaleString()}` : ""}` },
  G3: { endpoint: "stream:candles", agent: "chartist", text: () => "live candle update" },
  G5: { endpoint: "stream:pool-stats", agent: "flow", text: () => "live pool stats" },
  G1: { endpoint: "stream:price", agent: "executor", text: () => "live price tick" },
};
function reportLive(c: string, m: any) {
  const k = LIVE_KIND[c];
  if (!k) return;
  const key = `${c}:${m.pa ?? m.ta ?? ""}`;
  const now = Date.now();
  if (now - (lastLiveReport.get(key) ?? 0) < 6000) return;
  lastLiveReport.set(key, now);
  bus.emitEvent({ agent: k.agent, runId: null, type: "call", text: k.text(m), provider: "coingecko-ws", endpoint: k.endpoint, latencyMs: 0, data: { pool: m.pa ?? null } });
}

// ── REST fallback poller ────────────────────────────────────────────────
const lastTradeSeen = new Map<string, number>();
let pollTimer: NodeJS.Timeout | null = null;
function startPolling() {
  if (pollTimer) return;
  let n = 0;
  const tick = async () => {
    n++;
    for (const pool of poolRefs.keys()) {
      // back-pressure: never let live polling delay user-facing requests on a rate-limited plan
      if (backlogMs("/onchain/networks") > 2500) continue;
      const keyless = !config.coingecko.demoKey && !config.coingecko.proKey;
      const [o, tr] = await Promise.all([CG.poolOhlcv(pool, "minute", 1, { limit: 3 }), keyless && n % 2 ? Promise.resolve({ data: null } as any) : CG.poolTrades(pool)]);
      const list: number[][] = o.data?.data?.attributes?.ohlcv_list ?? [];
      for (const row of list.slice().reverse()) {
        const k: Candle = { pool, interval: "1m", t: row[0], o: row[1], h: row[2], l: row[3], c: row[4], v: row[5], via: "rest" };
        live.emit(`candle:${pool}`, k);
      }
      const trades: any[] = tr.data?.data ?? [];
      const seen = lastTradeSeen.get(pool) ?? 0;
      let maxT = seen;
      for (const x of trades.slice().reverse()) {
        const a = x.attributes;
        const t = Date.parse(a.block_timestamp);
        if (t <= seen) continue;
        maxT = Math.max(maxT, t);
        const isBuy = a.kind === "buy";
        live.emit(`trade:${pool}`, {
          pool,
          tx: a.tx_hash,
          from: a.tx_from_address ?? null,
          side: isBuy ? "buy" : "sell",
          tokenAmount: Number(isBuy ? a.to_token_amount : a.from_token_amount) || null,
          usd: Number(a.volume_in_usd) || null,
          priceUsd: Number(isBuy ? a.price_to_in_usd : a.price_from_in_usd) || null,
          t,
          via: "rest",
        } satisfies Trade);
      }
      lastTradeSeen.set(pool, maxT);
    }
  };
  pollTimer = setInterval(() => void tick().catch(() => {}), config.coingecko.proKey ? 8_000 : config.coingecko.demoKey ? 12_000 : 24_000);
  void tick().catch(() => {});
}

export function watchPool(pool: string, token?: string): () => void {
  const n = (poolRefs.get(pool) ?? 0) + 1;
  poolRefs.set(pool, n);
  if (token) tokenRefs.set(token, (tokenRefs.get(token) ?? 0) + 1);
  if (n === 1) {
    if (wsEnabled) {
      setPools("OnchainTrade", [pool], "set_pools");
      setPools("OnchainPoolStats", [pool], "set_pools");
      for (const iv of ohlcvIntervals) setPools("OnchainOHLCV", [pool], "set_pools", { interval: iv, token: "base" });
      if (token) setTokens([token], "set_tokens");
    } else startPolling();
  }
  return () => {
    const left = (poolRefs.get(pool) ?? 1) - 1;
    if (left <= 0) {
      poolRefs.delete(pool);
      if (wsEnabled) {
        setPools("OnchainTrade", [pool], "unset_pools");
        setPools("OnchainPoolStats", [pool], "unset_pools");
        for (const iv of ohlcvIntervals) setPools("OnchainOHLCV", [pool], "unset_pools", { interval: iv, token: "base" });
      }
    } else poolRefs.set(pool, left);
    if (token) {
      const tl = (tokenRefs.get(token) ?? 1) - 1;
      if (tl <= 0) {
        tokenRefs.delete(token);
        if (wsEnabled) setTokens([token], "unset_tokens");
      } else tokenRefs.set(token, tl);
    }
    if (!poolRefs.size && pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  };
}

export function startStream() {
  if (wsEnabled) connect();
}
