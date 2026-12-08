import { kvSet, kvGet } from "../store/db.ts";
import { claimRun, currentOwner } from "../owner.ts";
import { CG } from "../coingecko/endpoints.ts";
import { getMintState } from "../solana/rpc.ts";
import { readChart, toCandles } from "../ta/engine.ts";
import { agentContext, bus } from "../bus.ts";
import { scout, DEFAULT_RULES, type ScoutRules, type Candidate } from "./scout.ts";
import { runAgent, clamp, num } from "./types.ts";
import { audit } from "../lineage.ts";

export interface Screened {
  pool: string;
  mint: string;
  symbol: string;
  name?: string;
  image?: string;
  dex: string;
  priceUsd: number | null;
  liquidityUsd: number | null;
  volume24h: number | null;
  change1h: number | null;
  change24h: number | null;
  prescore: number;
  chart: { score: number; bias: string; rsi: number; trend: string; structure: string; patterns: string[]; sourceId: string } | null;
  security: { gtScore: number | null; mintAuthority: boolean | null; freezeAuthority: boolean | null; honeypot: boolean | null; top10Pct: number | null; sourceIds: string[] } | null;
  score: number;
  decision: "deep-dive" | "watch" | "reject";
  reasons: string[];
  why: string[];
}

export interface ScoutRun { runId: string; startedAt: number; finishedAt: number | null; rules: ScoutRules; scanned: number; lists: Record<string, number>; gaps: string[]; screened: Screened[]; deepDive: string | null; summary: string }

const latestByOwner = new Map<string, ScoutRun>();
/** The last Scout run of one browser. */
export function latestScoutFor(owner: string): ScoutRun | null {
  return latestByOwner.get(owner) ?? kvGet<ScoutRun | null>(`latestScout:${owner}`, null);
}
const say = (agent: "scout" | "sentinel" | "chartist", runId: string, text: string, type: "thought" | "status" = "thought", data?: unknown) => bus.emitEvent({ agent, runId, type, text, data });

/** Screen one candidate: onchain + CoinGecko security, then a 1h chart read. */
async function screen(c: Candidate, runId: string): Promise<Screened> {
  const [sec, chart] = await Promise.all([
    agentContext.run({ agent: "sentinel", runId }, async () => {
      const [info, mint] = await Promise.all([CG.tokenInfo(c.baseMint), getMintState(c.baseMint)]);
      const a = info.data?.data?.attributes ?? {};
      return {
        gtScore: num(a.gt_score),
        mintAuthority: mint.state ? Boolean(mint.state.mintAuthority) : null,
        freezeAuthority: mint.state ? Boolean(mint.state.freezeAuthority) : null,
        honeypot: a.is_honeypot === true || a.is_honeypot === "true" ? true : a.is_honeypot === false || a.is_honeypot === "false" ? false : null,
        top10Pct: num(a.holders?.distribution_percentage?.top_10),
        sourceIds: [info.source?.id, mint.source?.id].filter(Boolean) as string[],
      };
    }),
    agentContext.run({ agent: "chartist", runId }, async () => {
      const o = await CG.poolOhlcv(c.address, "hour", 1, { limit: 300 });
      if (!o.ok || !o.source) return null;
      const rd = readChart(toCandles(o.data?.data?.attributes?.ohlcv_list ?? []), "1h");
      if (!rd) return null;
      return { score: rd.score, bias: rd.bias, rsi: rd.indicators.rsi, trend: rd.trend.emaStack, structure: rd.structure.bias, patterns: rd.patterns.slice(0, 3).map((p) => p.name), sourceId: o.source.id };
    }),
  ]);
  const reasons: string[] = [];
  let decision: Screened["decision"] = "watch";
  if (sec.mintAuthority) reasons.push("mint authority is live");
  if (sec.freezeAuthority) reasons.push("freeze authority is live");
  if (sec.honeypot) reasons.push("flagged as honeypot");
  if (sec.gtScore !== null && sec.gtScore < 30) reasons.push(`low trust score ${sec.gtScore.toFixed(0)}`);
  const hardFail = sec.mintAuthority || sec.freezeAuthority || sec.honeypot;
  const secScore = clamp((sec.gtScore !== null ? (sec.gtScore - 50) / 50 : 0) + (sec.mintAuthority === false && sec.freezeAuthority === false ? 0.3 : 0) - (sec.top10Pct !== null && sec.top10Pct > 60 ? 0.3 : 0));
  const score = +clamp(c.prescore * 0.4 + (chart?.score ?? 0) * 0.35 + secScore * 0.25).toFixed(3);
  if (hardFail) decision = "reject";
  if (chart) reasons.push(`1h chart ${chart.bias} (${chart.score >= 0 ? "+" : ""}${chart.score.toFixed(2)}), RSI ${chart.rsi.toFixed(0)}`);
  if (sec.gtScore !== null && !hardFail) reasons.push(`trust score ${sec.gtScore.toFixed(0)}/100, authorities ${sec.mintAuthority === false && sec.freezeAuthority === false ? "renounced" : "unknown"}`);
  if (sec.top10Pct !== null) reasons.push(`top 10 hold ${sec.top10Pct.toFixed(0)}%`);
  return {
    pool: c.address, mint: c.baseMint, symbol: c.baseSymbol, name: c.baseName, image: c.baseImage, dex: c.dex, priceUsd: c.priceUsd, liquidityUsd: c.reserveUsd, volume24h: c.volume.h24,
    change1h: c.change.h1, change24h: c.change.h24, prescore: c.prescore, chart, security: sec, score, decision, reasons, why: c.why,
  };
}

/**
 * Agentic scan: Scout gathers and ranks pools, Sentinel and Chartist screen the
 * shortlist in parallel, Scout decides deep-dive / watch / reject with reasons,
 * and (optionally) hands the best candidate to the full agent team.
 */
export async function agenticScan(opts: { rules?: Partial<ScoutRules>; screenTop?: number; deepDive?: boolean; runId?: string; analyze?: (mint: string) => Promise<unknown> } = {}): Promise<ScoutRun> {
  const runId = opts.runId ?? "scout_" + Date.now().toString(36);
  const rules: ScoutRules = { ...DEFAULT_RULES, ...(opts.rules ?? {}) };
  const run: ScoutRun = { runId, startedAt: Date.now(), finishedAt: null, rules, scanned: 0, lists: {}, gaps: [], screened: [], deepDive: null, summary: "" };
  const owner = currentOwner() ?? "";
  claimRun(runId, owner || null);
  latestByOwner.set(owner, run);
  if (latestByOwner.size > 2000) latestByOwner.delete(latestByOwner.keys().next().value!);
  bus.emitEvent({ agent: "system", runId, type: "status", text: "agentic scan started", data: { state: "scout-start" } });
  const rep = await runAgent("scout", runId, "sweeping trending, new, top volume and hot pools", () => scout(rules));
  const cands: Candidate[] = (rep.details as any)?.candidates ?? [];
  run.scanned = (rep.details as any)?.scanned ?? 0;
  run.lists = (rep.details as any)?.lists ?? {};
  run.gaps = rep.gaps;
  const top = cands.slice(0, opts.screenTop ?? 6);
  say("scout", runId, top.length ? `shortlisted ${top.map((c) => c.baseSymbol).join(", ")}, sending to Sentinel and Chartist` : "nothing passed the rules");
  bus.emitEvent({ agent: "sentinel", runId, type: "status", text: `screening ${top.length} shortlisted tokens`, data: { state: "working" } });
  bus.emitEvent({ agent: "chartist", runId, type: "status", text: `reading 1h charts for ${top.length} candidates`, data: { state: "working" } });
  for (let i = 0; i < top.length; i += 2) {
    const batch = await Promise.all(top.slice(i, i + 2).map((c) => screen(c, runId)));
    for (const s of batch) {
      run.screened.push(s);
      const who = s.decision === "reject" ? "sentinel" : "chartist";
      say(who, runId, `${s.symbol}: ${s.reasons.slice(0, 2).join(" · ")}`);
      bus.emitEvent({ agent: "scout", runId, type: "metric", text: `screened ${s.symbol}`, data: { kind: "scout-candidate", candidate: s } });
    }
  }
  bus.emitEvent({ agent: "sentinel", runId, type: "handoff", text: `screened ${run.screened.length} tokens`, data: { state: "done", evidence: run.screened.length } });
  bus.emitEvent({ agent: "chartist", runId, type: "handoff", text: `read ${run.screened.filter((s) => s.chart).length} charts`, data: { state: "done", evidence: run.screened.length } });

  run.screened.sort((a, b) => (a.decision === "reject" ? 1 : 0) - (b.decision === "reject" ? 1 : 0) || b.score - a.score);
  const best = run.screened.find((s) => s.decision !== "reject" && s.score > 0.1);
  for (const s of run.screened) if (s.decision !== "reject") s.decision = s === best ? "deep-dive" : "watch";
  const rejected = run.screened.filter((s) => s.decision === "reject").length;
  run.summary = best
    ? `${run.scanned} pools scanned → ${run.screened.length} screened → ${rejected} rejected → deep-dive ${best.symbol} (score ${best.score >= 0 ? "+" : ""}${best.score.toFixed(2)})`
    : `${run.scanned} pools scanned → ${run.screened.length} screened → ${rejected} rejected → nothing strong enough for a deep-dive`;
  bus.emitEvent({ agent: "scout", runId, type: "verdict", text: run.summary, data: { kind: "scout-done", best: best?.symbol ?? null, pick: best ? { symbol: best.symbol, name: (best as any).name ?? "", image: (best as any).image ?? null, score: best.score } : null, screened: run.screened.length } });
  run.finishedAt = Date.now();
  if (owner) kvSet(`latestScout:${owner}`, run);
  audit("scout_run", runId, { scanned: run.scanned, screened: run.screened.map((s) => ({ s: s.symbol, d: s.decision, score: s.score })), best: best?.mint ?? null });
  if (best && opts.deepDive && opts.analyze) {
    run.deepDive = best.mint;
    say("scout", runId, `handing ${best.symbol} to the full team`);
    void opts.analyze(best.mint);
  }
  return run;
}
