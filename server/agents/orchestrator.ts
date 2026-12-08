import { randomBytes } from "node:crypto";
import { CG, flattenPool, indexIncluded, type FlatPool } from "../coingecko/endpoints.ts";
import { isValidPubkey } from "../solana/rpc.ts";
import { audit, derived, getSource, persistSources, registerEvidence, type Evidence, type SourceRef } from "../lineage.ts";
import { agentContext, bus } from "../bus.ts";
import { chartist } from "./chartist.ts";
import { sentinel } from "./sentinel.ts";
import { flow } from "./flow.ts";
import { narrative } from "./narrative.ts";
import { executor, computeSizing } from "./executor.ts";
import { fuse, type SafetyCheck } from "./arbiter.ts";
import { watchPool } from "../coingecko/stream.ts";
import { buildDeepDive } from "../reasoning/deepdive.ts";
import { scout, DEFAULT_RULES, type ScoutRules } from "./scout.ts";
import { evaluateDue } from "./auditor.ts";
import { agenticScan } from "./scoutRun.ts";
import { writeMemo } from "../reasoning/memo.ts";
import { saveSignal, listSignals } from "../store/signals.ts";
import { config, risk, riskCtx } from "../config.ts";
import { claimRun, currentOwner } from "../owner.ts";
import type { AgentReport, RiskFlag } from "./types.ts";

export interface Resolved { pool: FlatPool; poolSource: SourceRef; poolBody: unknown; decimals: number; alternatives: FlatPool[] }

/** Resolve a mint, pool address, symbol or name into the most liquid Solana pool. */
export async function resolveTarget(input: string): Promise<Resolved | { error: string }> {
  const q = input.trim();
  let poolAddr: string | null = null;
  let alternatives: FlatPool[] = [];
  if (isValidPubkey(q)) {
    const asPool = await CG.pool(q);
    if (asPool.ok && asPool.data?.data) poolAddr = q;
    else {
      const tp = await CG.tokenPools(q);
      if (tp.ok) {
        const inc = indexIncluded(tp.data);
        const pools = (tp.data?.data ?? []).map((p: any) => flattenPool(p, inc)).filter((p: FlatPool) => p.baseMint === q);
        // liquidity alone can be inflated: weigh real trading activity too
        const act = (p: FlatPool) => Math.sqrt(Math.max(0, p.reserveUsd ?? 0)) * Math.sqrt(1 + Math.max(0, p.volume.h24 ?? 0));
        pools.sort((a: FlatPool, b: FlatPool) => act(b) - act(a));
        alternatives = pools.slice(0, 6);
        poolAddr = pools[0]?.address ?? null;
      }
    }
  } else {
    const sr = await CG.searchPools(q);
    if (sr.ok) {
      const inc = indexIncluded(sr.data);
      const pools: FlatPool[] = (sr.data?.data ?? []).map((p: any) => flattenPool(p, inc));
      const norm = (s?: string) => (s ?? "").toLowerCase().replace(/^\$/, "");
      const exact = pools.filter((p) => norm(p.baseSymbol) === norm(q));
      // copycat tokens reuse popular symbols: rank by liquidity, with a boost for tokens CoinGecko lists
      const weight = (p: FlatPool) => Math.sqrt(Math.max(0, p.reserveUsd ?? 0)) * Math.sqrt(1 + Math.max(0, p.volume.h24 ?? 0)) * (p.baseCoingeckoId ? 3 : 1);
      const ranked = (exact.length ? exact : pools).sort((a, b) => weight(b) - weight(a));
      alternatives = ranked.slice(0, 6);
      poolAddr = ranked[0]?.address ?? null;
    }
  }
  if (!poolAddr) return { error: `could not resolve "${q}" to a Solana pool on CoinGecko/GeckoTerminal` };
  const pr = await CG.pool(poolAddr);
  if (!pr.ok || !pr.source) return { error: `pool ${poolAddr}: ${pr.error}` };
  const inc = indexIncluded(pr.data);
  const pool = flattenPool(pr.data.data, inc);
  const baseInc = inc.get(pr.data.data?.relationships?.base_token?.data?.id);
  return { pool, poolSource: pr.source, poolBody: pr.data, decimals: Number(baseInc?.attributes?.decimals ?? 6), alternatives };
}

const running = new Map<string, Promise<any>>();

export async function analyze(input: string, opts: { runId?: string; origin?: "user" | "watch" | "chat" } = {}) {
  // the same token researched under different personal limits is a different run
  // each browser gets its own run: the same token under different owners or limits is a different run
  const key = input.trim().toLowerCase() + "|" + (currentOwner() ?? "") + "|" + JSON.stringify(risk());
  if (running.has(key)) return running.get(key);
  const p = doAnalyze(input, opts).finally(() => running.delete(key));
  running.set(key, p);
  return p;
}

async function doAnalyze(input: string, opts: { runId?: string; origin?: "user" | "watch" | "chat" }) {
  const runId = opts.runId ?? "run_" + Date.now().toString(36) + randomBytes(2).toString("hex");
  claimRun(runId);
  const t0 = Date.now();
  bus.emitEvent({ agent: "system", runId, type: "status", text: `analysis started for "${input}"`, data: { state: "start", input, origin: opts.origin ?? "user" } });

  let resolved = await agentContext.run({ agent: "scout", runId }, () => resolveTarget(input));
  if ("error" in resolved) {
    // a single slow or empty answer from the data source should not fail the whole run: try once more
    bus.emitEvent({ agent: "scout", runId, type: "thought", text: "token lookup came back empty, trying once more" });
    await new Promise((r) => setTimeout(r, 1500));
    resolved = await agentContext.run({ agent: "scout", runId }, () => resolveTarget(input));
  }
  if ("error" in resolved) {
    bus.emitEvent({ agent: "system", runId, type: "error", text: resolved.error, data: { state: "failed" } });
    return { ok: false, runId, error: resolved.error };
  }
  const { pool, poolSource, poolBody, decimals } = resolved;
  const mint = pool.baseMint;
  const signalId = "sig_" + Date.now().toString(36) + randomBytes(3).toString("hex");
  bus.emitEvent({ agent: "scout", runId, type: "handoff", text: `found ${pool.baseSymbol}: ${pool.name} on ${pool.dex}, $${Math.round(pool.reserveUsd ?? 0).toLocaleString()} liquidity`, data: { state: "done", pool: pool.address, mint, symbol: pool.baseSymbol, name: pool.baseName ?? pool.baseSymbol, image: pool.baseImage ?? null } });

  // the Live Market Feed streams this pool's trades, candles and price while the team researches it (and a little after)
  const unwatchLive = watchPool(pool.address, mint);
  setTimeout(unwatchLive, 120_000);
  const { runAgent } = await import("./types.ts");
  const [ch, se, fl, na, ex] = await Promise.all([
    runAgent("chartist", runId, "reading charts across 5 timeframes", () => chartist(pool.address)),
    runAgent("sentinel", runId, "auditing mint, authorities, holders", () => sentinel(mint, pool.address, pool.fdvUsd && pool.priceUsd ? pool.fdvUsd / pool.priceUsd : null)),
    runAgent("flow", runId, "reading the tape and order flow", () => flow(pool, poolSource, poolBody, mint)),
    runAgent("narrative", runId, "pulling insights, news, category and market context", () => narrative({ mint, symbol: pool.baseSymbol, name: pool.baseName, coingeckoId: pool.baseCoingeckoId ?? null, tokenChg24h: pool.change.h24 })),
    runAgent("executor", runId, "checking executable price on Jupiter", () => executor({ mint, decimals, plan: null, confidence: 1, signalId })),
  ]);
  const reports: AgentReport<any>[] = [ch, se, fl, na, ex];
  const flags: RiskFlag[] = reports.flatMap((r) => r.flags);
  const gaps = reports.flatMap((r) => r.gaps);
  const evidence: Evidence[] = reports.flatMap((r) => r.evidence);

  // New tokens: CoinGecko has not computed FDV or market cap yet, so work them out from the live
  // pool price and the supply decoded from the mint account onchain.
  {
    const priceEv = evidence.find((e) => e.key === "price_usd" && e.value !== null);
    const supplyEv = evidence.find((e) => e.key === "supply" && e.value !== null);
    const price = Number(pool.priceUsd ?? priceEv?.value);
    const mintState = (se.details as any)?.mint;
    const supply = Number(supplyEv?.value ?? mintState?.supply);
    const replace = (key: string, ev: Evidence) => {
      const k = evidence.findIndex((e) => e.key === key);
      if (k >= 0) evidence.splice(k, 1);
      evidence.push(ev);
    };
    const missing = (key: string) => !evidence.some((e) => e.key === key && e.value !== null);
    const sid = supplyEv?.sourceId ?? poolSource.id;
    if (Number.isFinite(price) && price > 0 && Number.isFinite(supply) && supply > 0) {
      const value = price * supply;
      if (missing("fdv_usd")) replace("fdv_usd", derived("fdv_usd", "FDV", value, "usd", "live pool price times total supply read from the mint onchain", sid));
      // with minting renounced the supply is fixed, so for a fresh launch market cap equals FDV
      if (missing("mcap_usd") && mintState && !mintState.mintAuthority) replace("mcap_usd", derived("mcap_usd", "Market cap", value, "usd", "live pool price times supply; minting is renounced so the supply is fixed", sid));
    }
  }

  // Honeypot: CoinGecko only answers for tokens it has analysed, so most new tokens come back "unknown".
  // The sell test (buy, then sell the same tokens straight back) is the direct check: use it to decide.
  {
    const cg = evidence.find((e) => e.key === "is_honeypot")?.value;
    const st = (ex.details as any)?.sellTest;
    const stEv = evidence.find((e) => e.key === "sell_test");
    const cgYes = cg === true || cg === "true", cgNo = cg === false || cg === "false";
    let display: string, method: string;
    if (cgYes) (display = "Yes, flagged by CoinGecko"), (method = "CoinGecko's honeypot flag");
    else if (st?.status === "fail") (display = st.roundTripLossPct === null ? "Likely, there is no way to sell back" : `Likely, selling back loses ${st.roundTripLossPct}%`), (method = "sell test: a buy quote, then a quote to sell the same tokens back");
    else if (st?.status === "pass" || st?.status === "warn") (display = `No, sold back with ${st.roundTripLossPct}% round trip cost`), (method = "sell test: a buy quote, then a quote to sell the same tokens back");
    else if (cgNo) (display = "No, per CoinGecko"), (method = "CoinGecko's honeypot flag");
    else (display = "Unknown, no data and no trade route to test"), (method = "neither CoinGecko nor a sell test could answer");
    const srcId = stEv?.sourceId ?? evidence.find((e) => e.key === "is_honeypot")?.sourceId ?? poolSource.id;
    evidence.push(derived("honeypot_check", "Honeypot check", display, "text", method, srcId));
  }

  registerEvidence(evidence);
  const regime = (ch.details as any)?.readings?.find((r: any) => r.tf === "1h")?.volatility?.regime ?? "unknown";
  const fusion = await agentContext.run({ agent: "arbiter", runId }, async () => {
    bus.emitEvent({ agent: "arbiter", runId, type: "status", text: `fusing ${evidence.length} evidence items from ${reports.length} agents`, data: { state: "working" } });
    // ── safety gate: each check must be proven true, unknown counts as unproven ──
    const sd = se.details as any;
    const xd = ex.details as any;
    const ageH = pool.createdAt ? (Date.now() - pool.createdAt) / 3.6e6 : null;
    const b24 = pool.tx?.h24?.buyers ?? null, s24 = pool.tx?.h24?.sellers ?? null;
    const ha = sd?.holderAnalysis;
    const safety: SafetyCheck[] = [
      { key: "mint", label: "Mint and freeze powers checked onchain", proven: !!sd?.mint && !sd.mint.mintAuthority && !sd.mint.freezeAuthority && !sd.mint.permanentDelegate, detail: sd?.mint ? (sd.mint.mintAuthority || sd.mint.freezeAuthority ? "a mint or freeze power is still live" : "no mint, freeze or delegate powers") : "the mint account could not be read" },
      { key: "holders", label: "Holder spread", proven: !!ha && ha.top10WalletPct < 50 && (ha.largestWallet?.pct ?? 0) < 20, detail: ha ? `top 10 wallets ${ha.top10WalletPct.toFixed(1)}%, largest wallet ${(ha.largestWallet?.pct ?? 0).toFixed(1)}%` : "holder balances could not be read" },
      { key: "sell", label: "Sell test", proven: xd?.sellTest?.status === "pass" || xd?.sellTest?.status === "warn", detail: xd?.sellTest?.status === "unknown" || !xd?.sellTest ? "no buy quote to test a sale with" : xd.sellTest.roundTripLossPct !== null ? `round trip loses ${xd.sellTest.roundTripLossPct}%` : "no route to sell" },
      { key: "sellers", label: "Real sellers in the market", proven: b24 !== null && s24 !== null && (b24 < 50 ? s24 > 0 : s24 / b24 >= 0.15), detail: b24 !== null && s24 !== null ? `${s24} sellers vs ${b24} buyers in 24h` : "trading activity unknown" },
      { key: "age", label: `At least ${risk().minAgeHours}h of trading history`, proven: ageH !== null && ageH >= risk().minAgeHours, detail: ageH === null ? "launch time unknown" : ageH < 1 ? `only ${Math.max(1, Math.round(ageH * 60))} minutes old` : ageH < 48 ? `${ageH.toFixed(1)} hours old` : `${Math.round(ageH / 24).toLocaleString()} days old` },
      { key: "liquidity", label: "Enough liquidity to exit", proven: (pool.reserveUsd ?? 0) >= risk().minLiquidityUsd, detail: `$${Math.round(pool.reserveUsd ?? 0).toLocaleString()} in the pool` },
    ];
    const unproven = safety.filter((s) => !s.proven);
    bus.emitEvent({ agent: "arbiter", runId, type: "thought", text: unproven.length ? `safety gate: ${safety.length - unproven.length} of ${safety.length} proven, not proven: ${unproven.map((u) => u.label.toLowerCase()).join(", ")}` : `safety gate: all ${safety.length} checks proven` });
    return fuse(reports, flags, regime, safety);
  });
  const scores = Object.fromEntries(fusion.contributions.map((c) => [c.family, c.score]));
  // the full analysis is built before the memo, so the writer reasons over the same findings
  const deepDive = buildDeepDive({ evidence, flags, gaps, agents: Object.fromEntries(reports.map((r) => [r.agent, { details: r.details, scores: r.scores }])), fusion, pool });
  const memoContext = [
    `VERDICT ${fusion.verdict}, confidence ${(fusion.confidence * 100).toFixed(0)}%`,
    ...fusion.safety.map((g) => `SAFETY GATE ${g.proven ? "PROVEN" : "NOT PROVEN"}: ${g.label} (${g.detail})`),
    ...deepDive.flatMap((sec) => [`${sec.title.toUpperCase()} [${sec.status}]: ${sec.summary}`, ...sec.findings.slice(0, 6).map((x) => `  ${x.text}`)]),
  ];
  // the writer sees the safety gate too, so it cannot argue for a buy the gate has not cleared
  const unprovenSafety = fusion.safety.filter((s) => !s.proven);
  const memoGaps = [...gaps, ...unprovenSafety.map((s) => `SAFETY NOT PROVEN, ${s.label}: ${s.detail}. Do not recommend buying.`)];
  const memo = await agentContext.run({ agent: "arbiter", runId }, () =>
    writeMemo({ runId, symbol: pool.baseSymbol, evidence, flags, gaps: memoGaps, scores, composite: fusion.composite, confidence: fusion.confidence, context: memoContext }),
  );
  if (fusion.verdict !== "ACTIONABLE" && memo.stance === "long") memo.stance = "watch";
  const plan = (ch.details as any)?.plan ?? null;
  const exd: any = ex.details;
  if (exd) {
    exd.sizing = computeSizing(exd.maxExecutableUsd ?? null, fusion.confidence, plan);
    if (plan && exd.sizing.riskUsdAtStop === null && plan.riskPct) exd.sizing.riskUsdAtStop = +((exd.sizing.recommendedUsd * plan.riskPct) / 100).toFixed(2);
    if (fusion.verdict === "REJECTED") exd.sizing = { ...exd.sizing, recommendedUsd: 0, riskUsdAtStop: 0, basis: [...exd.sizing.basis, "rejected by risk policy, size 0"] };
    else if (unprovenSafety.length) exd.sizing = { ...exd.sizing, recommendedUsd: 0, riskUsdAtStop: 0, basis: [...exd.sizing.basis, "safety not proven yet, size 0"] };
  }
  bus.emitEvent({ agent: "arbiter", runId, type: "verdict", text: `${fusion.verdict} · ${fusion.direction} · composite ${fusion.composite >= 0 ? "+" : ""}${fusion.composite.toFixed(2)} · confidence ${(fusion.confidence * 100).toFixed(0)}% · grounding ${(memo.grounding * 100).toFixed(0)}%`, data: { state: "done", verdict: fusion.verdict } });

  const primary = (ch.details as any)?.readings?.find((r: any) => r.tf === "1h") ?? (ch.details as any)?.readings?.[0];
  const atr1h = primary?.indicators?.atrPct ?? null;
  const expectedMovePct = plan && plan.targets?.[0] ? Math.min(((plan.targets[0].price - plan.entry) / plan.entry) * 100, (atr1h ?? 5) * Math.sqrt(24)) : (atr1h ?? 3) * Math.sqrt(24) * 0.8;
  const entryPrice = exd?.refPrice ?? pool.priceUsd;

  // collect the sources behind every evidence item
  const sourceIds = new Set<string>([poolSource.id]);
  for (const e of evidence) sourceIds.add(e.sourceId);
  for (const r of reports) for (const id of Object.values((r.details as any)?.sourceByTf ?? {})) sourceIds.add(id as string);
  persistSources(sourceIds);
  const sources: Record<string, SourceRef> = {};
  for (const id of sourceIds) {
    const s = getSource(id);
    if (s) {
      const { body: _b, ...rest } = s as any;
      sources[id] = rest;
    }
  }

  const payload = {
    signalId,
    runId,
    createdAt: Date.now(),
    ms: Date.now() - t0,
    input,
    target: { mint, pool: pool.address, symbol: pool.baseSymbol, name: pool.baseName ?? pool.baseSymbol, image: pool.baseImage ?? null, dex: pool.dex, quote: pool.quoteSymbol, decimals, coingeckoId: pool.baseCoingeckoId ?? null, priceUsd: pool.priceUsd, alternatives: resolved.alternatives },
    fusion,
    memo,
    // section by section analysis built straight from the agents' measurements
    deepDive,
    flags,
    gaps,
    evidence,
    sources,
    agents: Object.fromEntries(reports.map((r) => [r.agent, { ok: r.ok, ms: r.ms, summary: r.summary, scores: r.scores, details: r.details }])),
    plan,
    expectedMovePct,
    entryPrice,
    entrySourceId: exd?.refSourceId ?? poolSource.id,
    // the limits this research was checked against (the visitor's own, or the defaults)
    policy: { ...risk() },
  };
  saveSignal({
    owner: currentOwner(),
    id: signalId,
    createdAt: payload.createdAt,
    mint,
    pool: pool.address,
    symbol: pool.baseSymbol,
    name: pool.baseName ?? pool.baseSymbol,
    direction: fusion.direction,
    score: fusion.composite,
    confidence: fusion.confidence,
    regime,
    entryPrice,
    entrySource: payload.entrySourceId,
    expectedMovePct,
    horizonHours: 24,
    verdict: fusion.verdict,
    families: scores,
    payload,
  });
  audit("signal", signalId, { mint, verdict: fusion.verdict, composite: fusion.composite, confidence: fusion.confidence, flags: flags.map((f) => f.code), evidence: evidence.length, sources: sourceIds.size, memoAuthor: memo.author, grounding: memo.grounding });
  bus.emitEvent({ agent: "system", runId, type: "signal", text: `${pool.baseSymbol}: ${fusion.verdict}`, data: { signalId, verdict: fusion.verdict, symbol: pool.baseSymbol, composite: fusion.composite, confidence: fusion.confidence, ms: payload.ms } });
  return { ok: true, runId, signal: payload };
}

// ── autonomous watch loop ─────────────────────────────────────────────────
export const watchState = { on: false, busy: false, lastScan: 0, nextScan: 0, rules: { ...DEFAULT_RULES } as ScoutRules, lastCandidates: [] as any[], analyzedRecently: new Map<string, number>() };
let watchTimer: NodeJS.Timeout | null = null;

export async function scanOnce(rules: ScoutRules = watchState.rules) {
  const { runAgent } = await import("./types.ts");
  const runId = "scan_" + Date.now().toString(36);
  const rep = await runAgent("scout", runId, "scanning Solana pools", () => scout(rules));
  watchState.lastScan = Date.now();
  watchState.lastCandidates = (rep.details as any)?.candidates ?? [];
  return rep;
}

export function startWatch(intervalSec = config.watchIntervalSec, deepPerCycle = 2) {
  if (watchTimer) return;
  watchState.on = true;
  watchState.nextScan = Date.now();
  bus.emitEvent({ agent: "system", runId: null, type: "status", text: "autonomous patrol on", data: { state: "watch", on: true } });
  const cycle = async () => {
    // a slow cycle must never overlap the next one
    if (watchState.busy || !watchState.on) return;
    watchState.busy = true;
    try {
      await evaluateDue();
      watchState.lastScan = Date.now();
      const run = await agenticScan({ rules: watchState.rules });
      const fresh = run.screened.filter((s) => s.decision !== "reject" && Date.now() - (watchState.analyzedRecently.get(s.mint) ?? 0) > 3 * 3.6e6).slice(0, deepPerCycle);
      for (const s of fresh) {
        // switched off mid round: stop before starting more research
        if (!watchState.on) break;
        watchState.analyzedRecently.set(s.mint, Date.now());
        await analyze(s.mint, { origin: "watch" });
      }
    } catch (e: any) {
      bus.emitEvent({ agent: "system", runId: null, type: "error", text: "a patrol round stopped early, the next one will retry" });
    }
    watchState.busy = false;
    watchState.nextScan = Date.now() + intervalSec * 1000;
  };
  // patrol always uses the default limits, never those of whoever switched it on
  riskCtx.exit(() => {
    void cycle();
    watchTimer = setInterval(cycle, intervalSec * 1000);
  });
}

export function stopWatch() {
  if (watchTimer) clearInterval(watchTimer);
  watchTimer = null;
  const was = watchState.on;
  watchState.on = false;
  watchState.nextScan = 0;
  if (was) bus.emitEvent({ agent: "system", runId: null, type: "status", text: "autonomous patrol off", data: { state: "watch", on: false } });
}

export { listSignals };
