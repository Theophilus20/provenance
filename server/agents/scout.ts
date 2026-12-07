import { CG, flattenPool, indexIncluded, type FlatPool } from "../coingecko/endpoints.ts";
import { PLAN_RANK, config, USDC_MINT, WSOL_MINT } from "../config.ts";
import { clamp, thought, type AgentReport } from "./types.ts";
import { derived, type Evidence } from "../lineage.ts";

export interface ScoutRules {
  minLiquidityUsd: number;
  minVolume24hUsd: number;
  maxAgeHours?: number;
  minGtScore?: boolean; // megafilter good_gt_score
  requireSocials?: boolean;
  limit: number;
}
export const DEFAULT_RULES: ScoutRules = { minLiquidityUsd: 50_000, minVolume24hUsd: 100_000, limit: 12 };

export interface Candidate extends FlatPool {
  lists: string[];
  sourceIds: string[];
  prescore: number;
  why: string[];
}

const SKIP_BASE = new Set([USDC_MINT, WSOL_MINT, "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", "USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB"]);

export async function scout(rules: ScoutRules = DEFAULT_RULES): Promise<Omit<AgentReport<{ candidates: Candidate[]; scanned: number; lists: Record<string, number> }>, "agent" | "ms" | "ok">> {
  const gaps: string[] = [];
  const lists: Record<string, number> = {};
  const byAddr = new Map<string, Candidate>();
  const analyst = PLAN_RANK[config.coingecko.plan] >= PLAN_RANK.analyst;

  const jobs: [string, Promise<any>][] = [
    ["trending 1h", CG.trendingPools("1h")],
    ["trending 6h", CG.trendingPools("6h")],
    ["new pools", CG.newPools()],
    ["top volume", CG.topPools("h24_volume_usd_desc")],
  ];
  if (analyst) {
    const checks = [rules.minGtScore ? "good_gt_score" : null, rules.requireSocials ? "has_social" : null].filter(Boolean).join(",");
    jobs.push(["megafilter momentum", CG.megafilter({ sort: "h1_trending", reserve_in_usd_min: rules.minLiquidityUsd, h24_volume_usd_min: rules.minVolume24hUsd, pool_created_hour_max: rules.maxAgeHours, checks: checks || undefined })]);
    jobs.push(["megafilter tx surge", CG.megafilter({ sort: "h24_tx_count_desc", reserve_in_usd_min: rules.minLiquidityUsd, tx_count_duration: "1h", tx_count_min: 150, buys_duration: "1h", buys_min: 80 })]);
    jobs.push(["trending search", CG.trendingSearch()]);
  } else gaps.push("used the trending, new and top volume lists this time");

  const results = await Promise.all(jobs.map(async ([name, p]) => ({ name, res: await p })));
  for (const { name, res } of results) {
    if (!res.ok) {
      gaps.push(`${name}: ${res.error}`);
      continue;
    }
    const inc = indexIncluded(res.data);
    const pools: any[] = (res.data?.data ?? []).filter((p: any) => !p.relationships?.network?.data?.id || p.relationships.network.data.id === "solana");
    lists[name] = pools.length;
    for (const p of pools) {
      const f = flattenPool(p, inc);
      if (!f.address || SKIP_BASE.has(f.baseMint)) continue;
      const ex = byAddr.get(f.address);
      if (ex) {
        ex.lists.push(name);
        ex.sourceIds.push(res.source.id);
      } else byAddr.set(f.address, { ...f, lists: [name], sourceIds: [res.source.id], prescore: 0, why: [] });
    }
  }
  thought("scout", `merged ${byAddr.size} unique pools from ${Object.keys(lists).length} lists`);

  const now = Date.now();
  const out: Candidate[] = [];
  for (const c of byAddr.values()) {
    if ((c.reserveUsd ?? 0) < rules.minLiquidityUsd) continue;
    if ((c.volume.h24 ?? 0) < rules.minVolume24hUsd) continue;
    if (rules.maxAgeHours && c.createdAt && (now - c.createdAt) / 3.6e6 > rules.maxAgeHours) continue;
    const accel = c.volume.h1 && c.volume.h24 ? (c.volume.h1 * 24) / c.volume.h24 : 1;
    const b = Number(c.tx?.h1?.buys ?? 0), s = Number(c.tx?.h1?.sells ?? 0);
    const buyShare = b + s > 0 ? b / (b + s) : 0.5;
    const by = Number(c.tx?.h1?.buyers ?? 0), sl = Number(c.tx?.h1?.sellers ?? 0);
    const mom = clamp((c.change.h1 ?? 0) / 15) * 0.6 + clamp((c.change.m5 ?? 0) / 5) * 0.4;
    const ps = clamp(mom * 0.3 + clamp((accel - 1) / 2) * 0.25 + clamp((buyShare - 0.5) * 4) * 0.2 + clamp((by / Math.max(1, sl) - 1)) * 0.1 + clamp((c.lists.length - 1) / 3) * 0.15, -1, 1);
    c.prescore = +ps.toFixed(3);
    if (accel > 1.8) c.why.push(`volume ${accel.toFixed(1)}× its 24h pace`);
    if (buyShare > 0.6) c.why.push(`${(buyShare * 100).toFixed(0)}% of 1h trades are buys`);
    if ((c.change.h1 ?? 0) > 5) c.why.push(`+${c.change.h1!.toFixed(1)}% in 1h`);
    if (c.lists.length > 1) c.why.push(`on ${c.lists.length} lists (${c.lists.join(", ")})`);
    if (c.createdAt && now - c.createdAt < 864e5) c.why.push(`pool ${(((now - c.createdAt) / 3.6e6)).toFixed(0)}h old`);
    out.push(c);
  }
  out.sort((a, b) => b.prescore - a.prescore);
  const candidates = out.slice(0, rules.limit);
  const evidence: Evidence[] = candidates.slice(0, 5).map((c) => derived(`scout_${c.address}`, `Scout prescore ${c.baseSymbol}`, c.prescore, "score", "0.3·momentum + 0.25·vol-accel + 0.2·buy-share + 0.1·buyer/seller + 0.15·list-overlap", c.sourceIds[0], [], "scout"));
  return {
    summary: `scanned ${byAddr.size} pools across ${Object.keys(lists).length} feeds → ${candidates.length} pass rules (liq ≥ $${rules.minLiquidityUsd.toLocaleString()}, vol ≥ $${rules.minVolume24hUsd.toLocaleString()})`,
    evidence,
    scores: {},
    flags: [],
    gaps,
    details: { candidates, scanned: byAddr.size, lists },
  };
}
