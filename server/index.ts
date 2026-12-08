import Fastify from "fastify";
import { timingSafeEqual } from "node:crypto";
import cors from "@fastify/cors";
import fstatic from "@fastify/static";
import { existsSync } from "node:fs";
import path from "node:path";
import { config, PLAN_RANK, USDC_MINT, WSOL_MINT, PAY_TOKENS, risk, riskCtx, personalRisk, RISK_BOUNDS } from "./config.ts";
import { bus, type AgentEvent } from "./bus.ts";
import { cgInfo } from "./coingecko/client.ts";
import { CG, flattenPool, indexIncluded } from "./coingecko/endpoints.ts";
import { startStream, streamState } from "./coingecko/stream.ts";
import { analyze, scanOnce, startWatch, stopWatch, watchState, listSignals, resolveTarget } from "./agents/orchestrator.ts";
import { evaluateDue, backtest } from "./agents/auditor.ts";
import { agenticScan, latestScoutFor } from "./agents/scoutRun.ts";
import { claimRun, ownerCtx, runOwner } from "./owner.ts";
import { getSignal, performance } from "./store/signals.ts";
import { kvGet, kvSet } from "./store/db.ts";
import { translate, LANGUAGES, dictionary, warmCatalog } from "./i18n.ts";
import { getSource, verifyAuditChain, readPath, audit, getEvidence, registerEvidence } from "./lineage.ts";
import { registerActions, guardTrade } from "./solana/actions.ts";
import { buildSwapTx } from "./solana/jupiter.ts";
import { draftSquadsSwap } from "./solana/squads.ts";
import { getSlotInfo, getTokenBalances, getSolBalance, isValidPubkey, connection } from "./solana/rpc.ts";
import { openLiveChart } from "./live.ts";
import { treasuryCheck } from "./treasury.ts";
import { createMission, listMissions, patrolState, setPatrol, touchPatrol, restorePatrols } from "./agents/missions.ts";
import { runLaunchRadar, latestRadarFor } from "./agents/launchRadar.ts";
import { TIMEFRAMES, type TF } from "./ta/engine.ts";
import { chat } from "./reasoning/chat.ts";
import { listModels, llmState } from "./reasoning/openrouter.ts";

// behind a hosting proxy the visitor's address comes from X-Forwarded-For; set TRUST_PROXY=0 when the server faces the internet directly
const app = Fastify({ logger: false, bodyLimit: 256_000, trustProxy: process.env.TRUST_PROXY !== "0" });
// open CORS: Solana Actions (Blinks) must be readable from any wallet or site
await app.register(cors, { origin: true });

// ── protection for a public deployment ────────────────────────────────────
/** Secret values that must never appear in a response, even inside an upstream error message. */
const SECRETS = [process.env.COINGECKO_PRO_API_KEY, process.env.COINGECKO_DEMO_API_KEY, process.env.OPENROUTER_API_KEY, process.env.JUPITER_API_KEY, process.env.ADMIN_TOKEN, config.solana.rpcUrl, ...(config.solana.rpcUrl.match(/[?&](?:api[-_]?key|token)=([^&]+)/gi) ?? []).map((m) => m.split("=")[1])].filter((x): x is string => typeof x === "string" && x.length >= 12);
const redact = (t: string) => SECRETS.reduce((acc, sec) => acc.split(sec).join("[hidden]"), t);

// each request runs with the visitor's own risk limits (sent by their browser), or the defaults
app.addHook("onRequest", (req, _reply, done) => {
  const limits = personalRisk(req.headers["x-pv-risk"]);
  // a browser that is still around keeps its personal patrol running, with its current limits
  // (the web app sends x-pv-client and the saved limits together on every API call)
  const id = String(req.headers["x-pv-client"] ?? "");
  if (/^[a-z0-9]{16,64}$/i.test(id)) touchPatrol(id, limits);
  // work started by this request belongs to this browser, and only this browser will see it
  ownerCtx.run(clientId(req), () => riskCtx.run(limits, done));
});

app.addHook("onSend", async (_req, reply, payload) => {
  reply.header("x-content-type-options", "nosniff");
  reply.header("referrer-policy", "strict-origin-when-cross-origin");
  reply.header("x-frame-options", "SAMEORIGIN");
  return typeof payload === "string" ? redact(payload) : payload;
});

/** Requests per minute for each visitor (by IP), per group of routes. Expensive work gets the tightest limits. */
const LIMITS: [RegExp, string, number][] = [
  [/^POST \/api\/(launches|scout)\/run/, "radar", 3],
  [/^POST \/api\/evaluate/, "evaluate", 4],
  [/^POST \/api\/missions/, "missions", 6],
  [/^POST \/api\/patrol/, "patrol", 10],
  [/^POST \/api\/chat/, "chat", 8],
  [/^POST \/api\/analyze/, "analyze", 12],
  [/^POST \/api\/(swap|squads|actions)\//, "trade", 30],
  [/^GET \/api\/(resolve|scan|backtest|treasury|live)\b/, "lookup", 40],
  [/^POST \/api\/i18n\/translate/, "translate", 150],
  [/^(GET|POST) \/api\//, "api", 600],
];
const hits = new Map<string, { n: number; reset: number }>();
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
}, 60_000).unref();
app.addHook("onRequest", async (req, reply) => {
  const key = `${req.method} ${req.url}`;
  const rule = LIMITS.find(([re]) => re.test(key));
  if (!rule) return;
  const id = `${rule[1]}:${req.ip}`;
  const now = Date.now();
  const h = hits.get(id);
  if (!h || h.reset < now) return void hits.set(id, { n: 1, reset: now + 60_000 });
  if (++h.n > rule[2]) {
    reply.header("retry-after", Math.ceil((h.reset - now) / 1000));
    return reply.code(429).send({ error: "Too many requests from your connection. Wait a minute and try again." });
  }
});

/**
 * Shared settings (the risk policy every verdict uses, and autonomous patrol) belong to whoever runs the server.
 * With ADMIN_TOKEN set, the operator unlocks them in Settings with that token. Without it, only a browser on the
 * same machine can change them, so a public deployment is safe by default.
 */
function isOperator(req: any): boolean {
  const token = process.env.ADMIN_TOKEN;
  if (token) {
    const got = Buffer.from(String(req.headers["x-admin-token"] ?? ""));
    const want = Buffer.from(token);
    return got.length === want.length && timingSafeEqual(got, want);
  }
  const addr = req.raw.socket?.remoteAddress ?? "";
  return !req.headers["x-forwarded-for"] && /^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(addr);
}
const OPERATOR_ONLY = "Only the person running this Provenance server can change this.";

/** Anonymous per-browser id sent by the web app; used only to keep missions private. */
function clientId(req: any): string {
  const v = String(req.headers["x-pv-client"] ?? "");
  return /^[a-z0-9]{16,64}$/i.test(v) ? v : "anon:" + (req.ip ?? "unknown");
}

function sse(reply: any) {
  reply.raw.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no", "access-control-allow-origin": "*" });
  const send = (event: string, data: unknown) => reply.raw.write(`event: ${event}\ndata: ${redact(JSON.stringify(data))}\n\n`);
  const ka = setInterval(() => reply.raw.write(": ka\n\n"), 15_000);
  return { send, close: () => clearInterval(ka) };
}

// ── status ────────────────────────────────────────────────────────────────
app.get("/api/health", async () => {
  const slot = await getSlotInfo();
  return {
    ok: true,
    coingecko: cgInfo(),
    stream: { ...streamState, subscribedChannels: [...streamState.subscribedChannels] },
    llm: { provider: "openrouter", enabled: llmState.enabled, hasKey: llmState.hasKey, model: llmState.model, calls: llmState.calls, promptTokens: llmState.promptTokens, completionTokens: llmState.completionTokens, lastError: llmState.lastError },
    solana: { rpc: new URL(config.solana.rpcUrl).host, ...(slot.data ?? {}), error: slot.error },
    watch: { on: watchState.on, lastScan: watchState.lastScan, nextScan: watchState.nextScan, rules: watchState.rules },
    policy: config.risk,
  };
});

// ── agent event stream (drives the 3D world + feed) ───────────────────────
// ── interface translation (cached per phrase and language) ─────────────
app.get("/api/i18n/languages", async () => ({ languages: LANGUAGES, enabled: true }));
// the whole known dictionary for a language: the browser applies it at once when you switch
app.get("/api/i18n/dict", async (req, reply) => {
  const lang = String((req.query as any).lang ?? "");
  if (!LANGUAGES[lang]) return reply.code(400).send({ error: "unknown language" });
  reply.header("cache-control", "no-cache");
  return { lang, dict: dictionary(lang) };
});
app.post("/api/i18n/translate", async (req, reply) => {
  const { lang, texts } = (req.body ?? {}) as { lang?: string; texts?: unknown };
  if (!lang || !LANGUAGES[lang] || !Array.isArray(texts)) return reply.code(400).send({ error: "lang and texts are required" });
  const clean = texts.filter((t): t is string => typeof t === "string" && t.length > 0 && t.length <= 600).slice(0, 150);
  return translate(lang, clean);
});

const BOOT_ID = Date.now().toString(36);
app.get("/api/events", async (req, reply) => {
  const { send, close } = sse(reply);
  const q = req.query as { since?: string; boot?: string; client?: string };
  const me = /^[a-z0-9]{16,64}$/i.test(q.client ?? "") ? q.client! : "";
  // every run is private: a browser only receives the live activity of research it started.
  // Events outside any run are limited to neutral system status (data source connected and similar).
  const mine = (ev: AgentEvent) => {
    if (ev.runId) return !!me && runOwner(ev.runId) === me;
    return ev.agent === "system" && (ev.type === "status" || ev.type === "tick") && (ev.data as any)?.state !== "watch";
  };
  // event numbers restart with the server: a client from an older boot gets the full recent history
  const since = q.boot === BOOT_ID ? Number(q.since ?? 0) : 0;
  send("hello", { boot: BOOT_ID });
  for (const ev of bus.history.filter((e) => e.seq > since && mine(e)).slice(-200)) send("agent", ev);
  const on = (ev: AgentEvent) => mine(ev) && send(ev.type === "tick" ? "tick" : "agent", ev);
  bus.on("event", on);
  req.raw.on("close", () => {
    bus.off("event", on);
    close();
  });
});

// ── live chart + tape for one pool ────────────────────────────────────────
app.get("/api/live/:pool", async (req, reply) => {
  const { pool } = req.params as { pool: string };
  const { mint, tf } = req.query as { mint?: string; tf?: string };
  const t = (tf && tf in TIMEFRAMES ? tf : "15m") as TF;
  const { send, close } = sse(reply);
  const stop = openLiveChart(pool, mint, t, send);
  req.raw.on("close", () => {
    stop();
    close();
  });
});

// ── analysis ──────────────────────────────────────────────────────────────
app.post("/api/analyze", async (req) => {
  const { query } = (req.body ?? {}) as { query?: string };
  if (typeof query !== "string" || !query.trim()) return { ok: false, error: "query required" };
  if (query.length > 200) return { ok: false, error: "That search is too long. Use a symbol, name or contract address." };
  const runId = "run_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  claimRun(runId);
  void analyze(query, { runId, origin: "user" });
  return { ok: true, runId };
});
app.get("/api/resolve", async (req) => {
  const r = await resolveTarget((req.query as any).q ?? "");
  return "error" in r ? { ok: false, error: r.error } : { ok: true, pool: r.pool, decimals: r.decimals, alternatives: r.alternatives };
});
app.get("/api/signals", async (req) => listSignals(60, clientId(req)));
app.get("/api/signals/:id", async (req, reply) => {
  const s = getSignal((req.params as any).id);
  if (!s) return reply.code(404).send({ error: "not found" });
  registerEvidence(s.payload?.evidence ?? []);
  return s;
});
app.get("/api/evidence/:id", async (req, reply) => {
  const e = getEvidence((req.params as any).id);
  if (!e) return reply.code(404).send({ error: "unknown evidence" });
  const s = getSource(e.sourceId);
  return { evidence: e, source: s ? { ...s, body: undefined } : null };
});
app.get("/api/sources/:id", async (req, reply) => {
  const s = getSource((req.params as any).id);
  if (!s) return reply.code(404).send({ error: "unknown source" });
  const p = (req.query as any).path as string | undefined;
  return { ...s, url: s.url, highlight: p ? readPath(s.body, p) : undefined };
});

// ── discovery / watch ─────────────────────────────────────────────────────
app.get("/api/scan", async (req) => {
  const q = req.query as any;
  const rules = { ...watchState.rules, ...(q.minLiq ? { minLiquidityUsd: Number(q.minLiq) } : {}), ...(q.minVol ? { minVolume24hUsd: Number(q.minVol) } : {}), ...(q.maxAge ? { maxAgeHours: Number(q.maxAge) } : {}) };
  const rep = await scanOnce(rules);
  return { summary: rep.summary, gaps: rep.gaps, ...(rep.details as any) };
});
app.post("/api/watch", async (req, reply) => {
  if (!isOperator(req)) return reply.code(403).send({ error: OPERATOR_ONLY });
  const { on, rules } = (req.body ?? {}) as { on?: boolean; rules?: any };
  for (const k of ["minLiquidityUsd", "minVolume24hUsd", "maxAgeHours"]) if (rules && k in rules) (watchState.rules as any)[k] = rules[k] === "" || rules[k] == null || !Number.isFinite(Number(rules[k])) ? undefined : Number(rules[k]);
  if (on) startWatch();
  else stopWatch();
  persistWatch();
  return { on: watchState.on, nextScan: watchState.nextScan, rules: watchState.rules };
});

// ── missions: plain-language tasks the agents plan and carry out ─────────
app.post("/api/missions", async (req, reply) => {
  const { text } = (req.body ?? {}) as { text?: string };
  if (!text?.trim()) return reply.code(400).send({ error: "describe the mission" });
  return createMission(text.trim().slice(0, 500), clientId(req));
});
app.get("/api/missions", async (req) => listMissions(clientId(req)));

// ── personal autonomous patrol: every visitor can run their own ───────────
app.get("/api/patrol", async (req) => patrolState(clientId(req)));
app.post("/api/patrol", async (req, reply) => {
  const b = (req.body ?? {}) as { on?: boolean; rules?: any; intervalSec?: number };
  const r = setPatrol(clientId(req), { on: typeof b.on === "boolean" ? b.on : undefined, rules: b.rules, intervalSec: b.intervalSec }, risk());
  return "error" in r ? reply.code(429).send(r) : r;
});

// ── launch radar: new tokens, researched in depth ─────────────────────────
// one Launch Radar run at a time per browser
const radarRunning = new Map<string, Promise<any>>();
app.post("/api/launches/run", async (req) => {
  const b = (req.body ?? {}) as { runId?: string; maxAgeHours?: number; minLiquidityUsd?: number };
  // a run id already used by another browser is ignored, so nobody can tap into someone else's live activity
  if (b.runId !== undefined && (!/^[\w-]{1,64}$/.test(String(b.runId)) || !claimRun(String(b.runId)))) b.runId = undefined;
  if (b.maxAgeHours !== undefined) b.maxAgeHours = Math.min(168, Math.max(1, Number(b.maxAgeHours) || 24));
  if (b.minLiquidityUsd !== undefined) b.minLiquidityUsd = Math.min(1e9, Math.max(0, Number(b.minLiquidityUsd) || 0));
  const me = clientId(req);
  let job = radarRunning.get(me);
  if (!job) {
    job = runLaunchRadar({ runId: b.runId, maxAgeHours: b.maxAgeHours ? Number(b.maxAgeHours) : undefined, minLiquidityUsd: b.minLiquidityUsd ? Number(b.minLiquidityUsd) : undefined }).finally(() => radarRunning.delete(me));
    radarRunning.set(me, job);
  }
  return job;
});
app.get("/api/launches", async (req) => latestRadarFor(clientId(req)) ?? { launches: [], feeds: {}, gaps: [] });

// ── agentic scout ─────────────────────────────────────────────────────────
app.post("/api/scout/run", async (req) => {
  const { runId: rid, rules, deepDive } = (req.body ?? {}) as { runId?: string; rules?: any; deepDive?: boolean };
  const runId = typeof rid === "string" && /^[\w-]{1,64}$/.test(rid) && claimRun(rid) ? rid : undefined;
  const clean: any = {};
  for (const k of ["minLiquidityUsd", "minVolume24hUsd", "maxAgeHours"]) if (rules?.[k] !== undefined && rules[k] !== "" && Number.isFinite(Number(rules[k]))) clean[k] = Number(rules[k]);
  return agenticScan({ runId, rules: clean, deepDive: Boolean(deepDive), analyze: (m) => analyze(m, { origin: "user" }) });
});
app.get("/api/scout/latest", async (req) => latestScoutFor(clientId(req)) ?? { screened: [] });

// ── settings ──────────────────────────────────────────────────────────────
// Risk limits are personal: each browser keeps its own and sends them with every request.
// This returns the defaults and the safety bounds. Only autonomous patrol is shared, so only the operator runs it.
app.get("/api/settings", async (req) => ({
  canEdit: isOperator(req),
  operatorToken: Boolean(process.env.ADMIN_TOKEN),
  defaults: config.risk,
  bounds: RISK_BOUNDS,
  risk: risk(),
  watch: { on: watchState.on, intervalSec: config.watchIntervalSec, rules: watchState.rules },
  llm: { enabled: llmState.enabled, provider: "openrouter" },
  coingecko: { plan: config.coingecko.plan, websocket: streamState.mode === "websocket", mcp: config.coingecko.mcp },
  solana: { rpc: new URL(config.solana.rpcUrl).host, jupiterKey: Boolean(config.solana.jupiterKey), publicBaseUrl: config.publicBaseUrl },
}));
function persistWatch() {
  kvSet("watch", { on: watchState.on, intervalSec: config.watchIntervalSec, rules: watchState.rules });
}
app.post("/api/settings", async (req, reply) => {
  if (!isOperator(req)) return reply.code(403).send({ error: OPERATOR_ONLY });
  // patrol settings only; risk limits live in each visitor's browser
  const body = (req.body ?? {}) as { watch?: { intervalSec?: number; rules?: any } };
  if (body.watch?.intervalSec) {
    config.watchIntervalSec = Math.max(60, Math.min(3600, Number(body.watch.intervalSec)));
    // restart a running patrol so the new interval takes effect now
    if (watchState.on) {
      stopWatch();
      startWatch();
    }
  }
  if (body.watch?.rules) for (const k of ["minLiquidityUsd", "minVolume24hUsd", "maxAgeHours"]) if (body.watch.rules[k] !== undefined) (watchState.rules as any)[k] = body.watch.rules[k] === "" ? undefined : Number(body.watch.rules[k]);
  audit("settings", null, { watchIntervalSec: config.watchIntervalSec, rules: watchState.rules });
  persistWatch();
  return { ok: true, watch: { intervalSec: config.watchIntervalSec, rules: watchState.rules } };
});

// ── self evaluation ───────────────────────────────────────────────────────
app.get("/api/performance", async (req) => performance(clientId(req)));
app.post("/api/evaluate", async () => evaluateDue());
app.get("/api/backtest/:pool", async (req) => backtest((req.params as any).pool));
app.get("/api/audit/verify", async () => verifyAuditChain());

// ── market overview (home screen) ─────────────────────────────────────────
app.get("/api/market", async () => {
  const [g, p, trend, tp, cats, ins] = await Promise.all([CG.global(), CG.simplePrice(["solana", "bitcoin", "ethereum", "jupiter-exchange-solana", "bonk", "dogwifcoin"]), CG.trending(), CG.trendingPools("1h"), CG.categories(), CG.insights({ per_page: 6 })]);
  const inc = tp.ok ? indexIncluded(tp.data) : new Map();
  return {
    global: g.ok ? { mcapChg24h: g.data.data.market_cap_change_percentage_24h_usd, btcDom: g.data.data.market_cap_percentage?.btc, totalMcap: g.data.data.total_market_cap?.usd, totalVol: g.data.data.total_volume?.usd, sourceId: g.source?.id } : null,
    prices: p.ok ? { ...p.data, sourceId: p.source?.id } : null,
    trendingCoins: trend.ok ? (trend.data.coins ?? []).slice(0, 12).map((c: any) => ({ id: c.item.id, symbol: c.item.symbol, name: c.item.name, thumb: c.item.thumb, rank: c.item.market_cap_rank, chg24h: c.item.data?.price_change_percentage_24h?.usd ?? null, sparkline: c.item.data?.sparkline })) : [],
    trendingPools: tp.ok ? (tp.data.data ?? []).slice(0, 16).map((x: any) => flattenPool(x, inc)) : [],
    trendingPoolsSourceId: tp.source?.id,
    categories: cats.ok ? (cats.data ?? []).filter((c: any) => c.market_cap > 5e7).slice(0, 10).map((c: any) => ({ id: c.id, name: c.name, chg24h: c.market_cap_change_24h, mcap: c.market_cap, vol: c.volume_24h, top: c.top_3_coins })) : [],
    insights: ins.ok ? (Array.isArray(ins.data) ? ins.data : []).slice(0, 6) : [],
    insightsError: ins.ok ? null : ins.error,
    plan: config.coingecko.plan,
  };
});

// ── LLM model selection (OpenRouter) ──────────────────────────────────────
app.get("/api/llm/models", async (_req, reply) => {
  try {
    return { current: llmState.model, hasKey: llmState.hasKey, models: await listModels() };
  } catch (e: any) {
    return reply.code(502).send({ error: e.message });
  }
});

// ── analyst chat (streamed) ───────────────────────────────────────────────
app.post("/api/chat", async (req, reply) => {
  const { messages: raw } = (req.body ?? {}) as { messages?: { role: "user" | "assistant"; content: string }[] };
  const messages = (Array.isArray(raw) ? raw : []).filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string").slice(-20).map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
  const { send, close } = sse(reply);
  try {
    await chat(messages, (ev) => send(ev.type, ev));
  } catch (e: any) {
    send("error", { message: e?.message ?? String(e) });
  }
  close();
  reply.raw.end();
});

// ── Solana: actions / swap / squads / treasury ────────────────────────────
registerActions(app);

// ── transaction status: the buy card only says "bought" once the chain confirms it ──
app.get("/api/tx/:sig", async (req, reply) => {
  const { sig } = req.params as { sig: string };
  if (!/^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(sig)) return reply.code(400).send({ error: "not a transaction signature" });
  try {
    const { value } = await connection.getSignatureStatuses([sig], { searchTransactionHistory: true });
    const st = value[0];
    if (!st) return { status: "pending" };
    if (st.err) return { status: "failed", err: JSON.stringify(st.err), slot: st.slot };
    return { status: st.confirmationStatus === "finalized" ? "finalized" : st.confirmationStatus === "confirmed" ? "confirmed" : "pending", slot: st.slot };
  } catch (e: any) {
    return { status: "unknown", error: "could not reach the Solana network" };
  }
});

app.post("/api/swap/build", async (req, reply) => {
  const { mint, amountUsd, account, signalId, pay } = (req.body ?? {}) as { mint: string; amountUsd: number; account: string; signalId?: string; pay?: string };
  if (typeof mint !== "string" || !isValidPubkey(mint) || typeof account !== "string" || !isValidPubkey(account)) return reply.code(400).send({ error: "mint and a valid account are required" });
  if (!Number.isFinite(Number(amountUsd)) || Number(amountUsd) <= 0 || Number(amountUsd) > 1_000_000) return reply.code(400).send({ error: "Enter an amount above zero." });
  const payKey = (pay && pay in PAY_TOKENS ? pay : "USDC") as keyof typeof PAY_TOKENS;
  const payTok = PAY_TOKENS[payKey];
  const g = await guardTrade(mint, Number(amountUsd), signalId);
  if (!g.ok) return reply.code(422).send({ error: g.reason });
  // the amount is chosen in USD; for SOL it is converted at CoinGecko's live SOL price
  let payUnits = Number(amountUsd);
  if (payKey === "SOL") {
    const sp = await CG.onchainTokenPrice([WSOL_MINT]);
    const solUsd = Number(sp.data?.data?.attributes?.token_prices?.[WSOL_MINT]);
    if (!Number.isFinite(solUsd) || solUsd <= 0) return reply.code(422).send({ error: "No live SOL price right now. Try USDC or USDT." });
    payUnits = Number(amountUsd) / solUsd;
  }
  const built = await buildSwapTx(payTok.mint, mint, String(Math.round(payUnits * 10 ** payTok.decimals)), account);
  if (!built.tx) return reply.code(422).send({ error: built.error });
  const s = signalId ? getSignal(signalId) : null;
  let gapBps: number | null = null;
  if (s?.payload?.target?.decimals !== undefined && built.quote?.outAmount) {
    const eff = Number(amountUsd) / (Number(built.quote.outAmount) / 10 ** s.payload.target.decimals);
    gapBps = ((eff - g.refPrice!) / g.refPrice!) * 10_000;
    if (Math.abs(gapBps) > risk().maxPriceGapBps) return reply.code(422).send({ error: `price gap ${gapBps.toFixed(0)} bps exceeds ${risk().maxPriceGapBps} bps policy`, gapBps });
  }
  audit("swap_built", signalId ?? null, { mint, amountUsd, pay: payKey, account, via: built.via, gapBps });
  return { transaction: built.tx, via: built.via, gapBps, refPrice: g.refPrice, outAmount: built.quote?.outAmount, pay: payKey, payAmount: +payUnits.toFixed(payKey === "SOL" ? 4 : 2), requiresApproval: Number(amountUsd) > risk().humanApprovalUsd };
});

app.post("/api/squads/propose", async (req, reply) => {
  const { multisig, member, mint, amountUsd, direction, signalId, decimals } = (req.body ?? {}) as any;
  if (![multisig, member, mint].every((x) => typeof x === "string" && isValidPubkey(x))) return reply.code(400).send({ error: "multisig, member and mint must be valid addresses" });
  const dir = direction === "sell" ? "sell" : "buy";
  if (dir === "buy") {
    const g = await guardTrade(mint, Number(amountUsd), signalId);
    if (!g.ok) return reply.code(422).send({ error: g.reason });
  }
  try {
    const amountRaw = dir === "buy" ? String(Math.round(Number(amountUsd) * 1e6)) : String(Math.round(Number(req.body && (req.body as any).amountTokens) * 10 ** Number(decimals ?? 6)));
    const out = await draftSquadsSwap({ multisig, member, mint, amountRaw, direction: dir, memo: `Provenance ${signalId ?? ""}`.trim() });
    audit("squads_draft", signalId ?? null, { multisig, mint, amountUsd, dir, index: out.transactionIndex });
    return out;
  } catch (e: any) {
    return reply.code(422).send({ error: e?.message ?? String(e) });
  }
});

app.get("/api/treasury/:address", async (req, reply) => {
  const { address } = req.params as { address: string };
  if (!isValidPubkey(address)) return reply.code(400).send({ error: "invalid address" });
  return treasuryCheck(address, req.query as any);
});

// ── static UI (production build) ──────────────────────────────────────────
const dist = path.resolve("dist");
if (existsSync(dist)) {
  await app.register(fstatic, { root: dist, prefix: "/" });
  app.setNotFoundHandler((req, reply) => (req.url.startsWith("/api") ? reply.code(404).send({ error: "not found" }) : reply.sendFile("index.html")));
}

startStream();
// fill in every language for phrases already seen, so a first switch is instant
setTimeout(() => warmCatalog(), 5_000);
setInterval(() => void evaluateDue().catch(() => {}), 60_000);
// restore saved settings and resume autonomous patrol if it was on before a restart
restorePatrols();
{
  const w = kvGet<{ on: boolean; intervalSec: number; rules: any } | null>("watch", null);
  if (w) {
    if (w.intervalSec) config.watchIntervalSec = w.intervalSec;
    if (w.rules) Object.assign(watchState.rules, w.rules);
    if (w.on) startWatch();
  }
}
await app.listen({ port: config.port, host: "0.0.0.0" });
console.log(`\n  Provenance server · http://localhost:${config.port}`);
console.log(`  CoinGecko plan: ${config.coingecko.plan} · stream: ${streamState.mode} · LLM: ${llmState.enabled ? `openrouter/${llmState.model}` : llmState.hasKey ? "openrouter (pick a model in the UI)" : "off (deterministic memos)"}\n`);
