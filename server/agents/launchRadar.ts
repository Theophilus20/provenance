import { kvSet, kvGet } from "../store/db.ts";
import { claimRun, currentOwner } from "../owner.ts";
import { analyzeHolders } from "./holders.ts";
import { CG, flattenPool, indexIncluded, type FlatPool } from "../coingecko/endpoints.ts";
import { getMintState, getAllHolders } from "../solana/rpc.ts";
import { quote } from "../solana/jupiter.ts";
import { readChart, toCandles } from "../ta/engine.ts";
import { agentContext, bus } from "../bus.ts";
import { config, PLAN_RANK, USDC_MINT, WSOL_MINT } from "../config.ts";
import { audit, derived, fromSource, registerEvidence, persistSources, type Evidence } from "../lineage.ts";
import { clamp, num } from "./types.ts";

/**
 * Launch Radar: finds newly launched Solana tokens across CoinGecko's onchain
 * feeds and researches each one in depth before anyone should touch it.
 */

export interface Launch {
  pool: string;
  mint: string;
  symbol: string;
  name?: string;
  image?: string;
  dex: string;
  ageHours: number | null;
  priceUsd: number | null;
  liquidityUsd: number | null;
  fdvUsd: number | null;
  volume1h: number | null;
  volume24h: number | null;
  change1h: number | null;
  foundIn: string[];
  checks: {
    mintAuthority: boolean | null;
    freezeAuthority: boolean | null;
    honeypot: boolean | null;
    token2022Risk: string[];
    gtScore: number | null;
    gtDetails: Record<string, number> | null;
    holders: number | null;
    top10Pct: number | null;
    devPct: number | null;
    holderGrowthPct: number | null;
    launchpad: { graduation: number | null; completed: boolean | null } | null;
    socials: string[];
    buyers1h: number | null;
    sellers1h: number | null;
    buyShare1h: number | null;
    volAccel: number | null;
    liquidityRemovedUsd: number | null;
    smartMoneyHolding: number | null;
    chart: { tf: string; score: number; bias: string; bars: number } | null;
  };
  score: number; // 0..100 launch quality
  coverage: number; // 0..1 share of the checklist that had data
  grade: "A" | "B" | "C" | "D" | "F";
  decision: "research" | "watch" | "avoid";
  reasons: string[];
  redFlags: string[];
  evidence: Evidence[];
}

export interface RadarRun { runId: string; startedAt: number; finishedAt: number | null; feeds: Record<string, number>; candidates: number; launches: Launch[]; gaps: string[]; summary: string; relaxed?: { minLiquidityUsd: number; maxAgeHours: number } }
const latestByOwner = new Map<string, RadarRun>();
/** The last Launch Radar run of one browser. */
export function latestRadarFor(owner: string): RadarRun | null {
  return latestByOwner.get(owner) ?? kvGet<RadarRun | null>(`latestRadar:${owner}`, null);
}

const SKIP = new Set([USDC_MINT, WSOL_MINT, "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"]);

async function deepScreen(p: FlatPool & { foundIn: string[] }, runId: string): Promise<Launch> {
  const ev: Evidence[] = [];
  const reasons: string[] = [];
  const red: string[] = [];
  const analyst = PLAN_RANK[config.coingecko.plan] >= PLAN_RANK.analyst;

  // Sentinel: security + holders
  const sec = await agentContext.run({ agent: "sentinel", runId }, async () => {
    const [info, mint, hchart] = await Promise.all([CG.tokenInfo(p.baseMint), getMintState(p.baseMint), analyst ? CG.holdersChart(p.baseMint, "7") : Promise.resolve(null)]);
    const a = info.data?.data?.attributes ?? {};
    if (info.ok && info.source) {
      ev.push(fromSource(info.source, info.data, "data.attributes.gt_score", "gt_score", "CoinGecko trust score", "score"));
      ev.push(fromSource(info.source, info.data, "data.attributes.holders.count", "holder_count", "Holders", "count"));
      ev.push(fromSource(info.source, info.data, "data.attributes.holders.distribution_percentage.top_10", "top10_pct", "Top 10 holders", "pct"));
    }
    if (mint.state) ev.push(derived("rpc_mint_authority", "Mint authority (onchain)", mint.state.mintAuthority ?? "none", "text", "decoded from mint account", mint.source.id));
    let growth: number | null = null;
    if (hchart && hchart.ok && hchart.source) {
      const pts: any[] = hchart.data?.data?.attributes?.token_holders_list ?? hchart.data?.data?.attributes?.holders_list ?? [];
      const first = num(pts[0]?.[1]), last = num(pts.at(-1)?.[1]);
      if (first && last) {
        growth = ((last - first) / first) * 100;
        ev.push(derived("holder_growth", "Holder growth (chart window)", growth, "pct", "first vs last point of holders_chart", hchart.source.id));
      }
    }
    const t22: string[] = [];
    if (mint.state?.permanentDelegate) t22.push("permanent delegate");
    if (mint.state?.transferHookProgram) t22.push("transfer hook");
    if (mint.state?.transferFeeBps) t22.push(`transfer fee ${(mint.state.transferFeeBps / 100).toFixed(2)}%`);
    if (mint.state?.defaultFrozen) t22.push("frozen by default");
    let chainHolders: ReturnType<typeof analyzeHolders> = null;
    let chainCount: number | null = null;
    // scan the chain when CoinGecko lacks the holder count or the top 10 split (skipped for very large tokens)
    const cgCount = num(a.holders?.count);
    if ((cgCount === null || num(a.holders?.distribution_percentage?.top_10) === null) && (cgCount === null || cgCount < 50_000) && mint.state && mint.state.supply > 0) {
      const all = await getAllHolders(p.baseMint, mint.state.program, mint.state.decimals);
      if (all.data) {
        chainCount = all.data.holders.length;
        chainHolders = analyzeHolders(all.data.holders.map((h) => ({ address: h.owner, amount: h.amount })), mint.state.supply, "onchain");
        if (cgCount === null) ev.push(derived("holder_count", "Holders", chainCount, "count", `wallets with a balance among ${all.data.accounts} token accounts read onchain`, all.source.id));
        if (chainHolders) ev.push(derived("top10_pct", "Top 10 wallets", chainHolders.top10WalletPct, "pct", "largest personal wallets over the onchain supply; pools and curves left out", all.source.id));
      }
    }
    const socials = [a.twitter_handle && "X", a.telegram_handle && "Telegram", a.discord_url && "Discord", (a.websites ?? []).length && "website"].filter(Boolean) as string[];
    return {
      mintAuthority: mint.state ? Boolean(mint.state.mintAuthority) : null,
      freezeAuthority: mint.state ? Boolean(mint.state.freezeAuthority) : null,
      honeypot: a.is_honeypot === true || a.is_honeypot === "true" ? true : a.is_honeypot === false || a.is_honeypot === "false" ? false : null,
      token2022Risk: t22,
      gtScore: num(a.gt_score),
      gtDetails: a.gt_score_details ?? null,
      holders: num(a.holders?.count) ?? chainCount,
      top10Pct: num(a.holders?.distribution_percentage?.top_10) ?? chainHolders?.top10WalletPct ?? null,
      chainHolders,
      devPct: num(a.developer_holding_percentage),
      holderGrowthPct: growth,
      launchpad: a.launchpad_details ? { graduation: num(a.launchpad_details.graduation_percentage), completed: a.launchpad_details.completed ?? null } : null,
      socials,
    };
  });

  // Flow: tape + liquidity events + smart money
  const flow = await agentContext.run({ agent: "flow", runId }, async () => {
    const [liq, traders] = await Promise.all([analyst ? CG.liquidityEvents(p.address) : Promise.resolve(null), analyst ? CG.topTraders(p.baseMint) : Promise.resolve(null)]);
    const b = num(p.tx?.h1?.buys), s = num(p.tx?.h1?.sells);
    let removed: number | null = null;
    if (liq && liq.ok && liq.source) {
      const evs: any[] = liq.data?.data ?? [];
      removed = evs.filter((e) => /remove|burn|withdraw/i.test(e.attributes?.kind ?? e.attributes?.event_type ?? "")).reduce((t, e) => t + (num(e.attributes?.volume_in_usd ?? e.attributes?.amount_in_usd) ?? 0), 0);
      ev.push(derived("liq_removed", "Liquidity removed (recent events)", removed, "usd", "sum of remove events", liq.source.id));
    }
    let smart: number | null = null;
    if (traders && traders.ok && traders.source) {
      const list: any[] = traders.data?.data?.attributes?.traders ?? [];
      if (list.length) smart = (list.filter((t) => (num(t.unrealized_pnl_usd) ?? 0) !== 0).length / list.length) * 100;
      if (smart !== null) ev.push(derived("smart_money_holding", "Top PnL traders still holding", smart, "pct", "share of top traders with open positions", traders.source.id));
    }
    return {
      buyers1h: num(p.tx?.h1?.buyers),
      sellers1h: num(p.tx?.h1?.sellers),
      buyShare1h: b !== null && s !== null && b + s > 0 ? (b / (b + s)) * 100 : null,
      volAccel: p.volume.h1 !== null && p.volume.h24 ? (p.volume.h1 * 24) / p.volume.h24 : null,
      liquidityRemovedUsd: removed,
      smartMoneyHolding: smart,
    };
  });

  // Chartist: early chart on fine timeframes
  const chart = await agentContext.run({ agent: "chartist", runId }, async () => {
    for (const [tf, timeframe, agg] of [["5m", "minute", 5], ["1m", "minute", 1]] as const) {
      const o = await CG.poolOhlcv(p.address, timeframe, agg, { limit: 300 });
      const list = o.data?.data?.attributes?.ohlcv_list ?? [];
      const rd = list.length >= 60 ? readChart(toCandles(list), tf) : null;
      if (rd && o.source) {
        ev.push(derived(`ta_score_${tf}`, `Early chart score ${tf}`, rd.score, "score", `chart reader over ${rd.bars} ${tf} candles`, o.source.id));
        return { tf, score: rd.score, bias: rd.bias, bars: rd.bars };
      }
    }
    return null;
  });

  const checks = { ...sec, ...flow, chart };

  // ── scam pattern checks: who really holds the supply, and is anyone able to sell ──
  const supplyHint = p.fdvUsd && p.priceUsd ? p.fdvUsd / p.priceUsd : 0;
  let walletTop10: number | null = null;
  let largestWallet: number | null = null;
  if (analyst && supplyHint > 0) {
    const th = await CG.topHolders(p.baseMint);
    if (th.ok && th.source) {
      const rows = (th.data?.data?.attributes?.holders ?? []).map((h: any) => ({ address: String(h.address), amount: Number(h.amount), label: h.label ?? null }));
      const ha = analyzeHolders(rows, supplyHint, "coingecko");
      if (ha) {
        walletTop10 = ha.top10WalletPct;
        largestWallet = ha.largestWallet?.pct ?? 0;
        ev.push(derived("top10_wallets_pct", "Top 10 wallets share", walletTop10, "pct", "balances from CoinGecko's top holders over supply; pools and program accounts left out", th.source.id));
        if (largestWallet >= 20) red.push(`one wallet holds ${largestWallet.toFixed(0)}%`);
        if (walletTop10 >= 50) red.push(`top 10 wallets hold ${walletTop10.toFixed(0)}%`);
        const cl = ha.lookalikeClusters.sort((x, y) => y.pct - x.pct)[0];
        if (cl && cl.pct >= 15) red.push(`${cl.count} wallets with matching balances`);
      }
    }
  }
  if (walletTop10 === null && checks.chainHolders) {
    const ha = checks.chainHolders;
    walletTop10 = ha.top10WalletPct;
    largestWallet = ha.largestWallet?.pct ?? 0;
    if (largestWallet >= 20) red.push(`one wallet holds ${largestWallet.toFixed(0)}%`);
    if (walletTop10 >= 50) red.push(`top 10 wallets hold ${walletTop10.toFixed(0)}%`);
    const cl = ha.lookalikeClusters.sort((x, y) => y.pct - x.pct)[0];
    if (cl && cl.pct >= 15) red.push(`${cl.count} wallets with matching balances`);
  }
  if (checks.top10Pct === null && walletTop10 !== null) checks.top10Pct = walletTop10;
  // sell test: quote a $25 buy, then quote selling those exact tokens back to USDC
  let sellTest: { ok: boolean | null; lossPct: number | null } = { ok: null, lossPct: null };
  {
    const buy = await quote(USDC_MINT, p.baseMint, String(25 * 1e6), 300).catch(() => null);
    if (buy?.quote && Number(buy.quote.outAmount) > 0) {
      const back = await quote(p.baseMint, USDC_MINT, String(buy.quote.outAmount), 300).catch(() => null);
      if (back?.quote) {
        const usdBack = Number(back.quote.outAmount) / 1e6;
        const loss = (1 - usdBack / 25) * 100;
        sellTest = { ok: loss <= 25, lossPct: +loss.toFixed(1) };
        if (back.quote.source) ev.push(derived("sell_test", "Sell test", `$25 in, $${usdBack.toFixed(2)} back`, "text", "Jupiter buy quote, then a quote to sell the same tokens back", back.quote.source.id));
        if (loss > 25) red.push(`selling back loses ${loss.toFixed(0)}%`);
      } else {
        sellTest = { ok: false, lossPct: null };
        red.push("no way to sell it back");
      }
    }
  }
  if (checks.honeypot === null && sellTest.ok !== null) checks.honeypot = !sellTest.ok;
  (checks as any).sellLossPct = sellTest.lossPct;
  const b24 = p.tx?.h24?.buyers ?? null, s24 = p.tx?.h24?.sellers ?? null;
  const sellerRatio = b24 !== null && s24 !== null && b24 >= 50 ? s24 / b24 : null;
  if (sellerRatio !== null && sellerRatio < 0.06) red.push(`only ${s24} sellers vs ${b24} buyers`);
  // ── scoring ──
  if (checks.mintAuthority) red.push("mint authority live");
  if (checks.freezeAuthority) red.push("freeze authority live");
  if (checks.honeypot && !red.some((r) => /sell/.test(r))) red.push("honeypot flag");
  red.push(...checks.token2022Risk.filter((x) => /delegate|frozen/.test(x)));
  if (checks.liquidityRemovedUsd !== null && p.reserveUsd && checks.liquidityRemovedUsd > p.reserveUsd * 0.3) red.push("large liquidity removals");
  if (checks.devPct !== null && checks.devPct > 15) red.push(`dev holds ${checks.devPct.toFixed(0)}%`);
  if (walletTop10 === null && checks.top10Pct !== null && checks.top10Pct > 80) red.push(`top 10 hold ${checks.top10Pct.toFixed(0)}%`);
  const parts: [number, number][] = [];
  const push = (v: number | null, w: number) => v !== null && parts.push([clamp(v, 0, 1), w]);
  push(checks.gtScore !== null ? checks.gtScore / 100 : null, 2);
  push(checks.mintAuthority === null ? null : checks.mintAuthority || checks.freezeAuthority ? 0 : 1, 2.5);
  push(walletTop10 !== null ? 1 - Math.min(1, Math.max(0, (walletTop10 - 10) / 40)) : checks.top10Pct !== null ? 1 - Math.min(1, Math.max(0, (checks.top10Pct - 15) / 60)) : null, 1.5);
  push(checks.holders !== null ? Math.min(1, Math.log10(Math.max(1, checks.holders)) / 4) : null, 1);
  push(checks.holderGrowthPct !== null ? 0.5 + clamp(checks.holderGrowthPct / 100, -0.5, 0.5) : null, 1);
  push(checks.buyShare1h !== null ? checks.buyShare1h / 100 : null, 1);
  push(sellerRatio !== null ? Math.min(1, sellerRatio / 0.35) : null, 1.2);
  push(p.reserveUsd !== null ? Math.min(1, Math.log10(Math.max(1, p.reserveUsd)) / 6) : null, 1.5);
  push(checks.chart ? 0.5 + checks.chart.score / 2 : null, 1.2);
  push(checks.socials.length ? Math.min(1, checks.socials.length / 3) : 0, 0.6);
  push(checks.launchpad ? (checks.launchpad.completed ? 1 : (checks.launchpad.graduation ?? 0) / 100) : null, 0.8);
  const wsum = parts.reduce((t, [, w]) => t + w, 0);
  // how much of the full checklist actually had data: missing data must never inflate a grade
  const possible = 13.5 + (checks.launchpad ? 0.8 : 0);
  const coverage = Math.min(1, wsum / possible);
  const raw = wsum ? (parts.reduce((t, [v, w]) => t + v * w, 0) / wsum) * 100 : 0;
  let score = 50 + (raw - 50) * Math.min(1, coverage / 0.75);
  if (red.length) score = Math.min(score, 25);
  score = Math.round(score);
  const thin = coverage < 0.6;
  const lowTrust = checks.gtScore !== null && checks.gtScore < 35;
  let grade: Launch["grade"] = score >= 75 ? "A" : score >= 62 ? "B" : score >= 48 ? "C" : score >= 32 ? "D" : "F";
  if ((thin || lowTrust) && (grade === "A" || grade === "B")) grade = "C";
  // holder spread unknown on a fresh launch: worth watching, never a top pick
  if (walletTop10 === null && (grade === "A" || grade === "B")) grade = "C";
  const decision: Launch["decision"] = red.length ? "avoid" : thin || lowTrust || walletTop10 === null ? (score >= 40 ? "watch" : "avoid") : score >= 62 ? "research" : score >= 40 ? "watch" : "avoid";
  if (walletTop10 === null) reasons.push("holder spread could not be verified yet");
  else reasons.push(`top 10 wallets hold ${walletTop10.toFixed(0)}%${largestWallet ? `, largest ${largestWallet.toFixed(1)}%` : ""}`);
  if (sellerRatio !== null) reasons.push(`${s24} sellers vs ${b24} buyers in 24h`);
  if (thin) reasons.push(`too new to judge: only ${Math.round(coverage * 100)}% of checks have data yet`);
  if (lowTrust) reasons.push(`low trust score ${checks.gtScore!.toFixed(0)}`);
  if (checks.mintAuthority === false && checks.freezeAuthority === false) reasons.push("authorities renounced");
  if (checks.gtScore !== null) reasons.push(`trust score ${checks.gtScore.toFixed(0)}/100`);
  if (checks.holders !== null) reasons.push(`${checks.holders.toLocaleString()} holders${checks.top10Pct !== null ? `, top 10 hold ${checks.top10Pct.toFixed(0)}%` : ""}`);
  if (checks.buyShare1h !== null) reasons.push(`${checks.buyShare1h.toFixed(0)}% of 1h trades are buys`);
  if (checks.chart) reasons.push(`${checks.chart.tf} chart ${checks.chart.bias}`);
  if (checks.launchpad) reasons.push(checks.launchpad.completed ? "graduated from launchpad" : `launchpad ${checks.launchpad.graduation?.toFixed(0) ?? "?"}% to graduation`);
  if (!checks.socials.length) reasons.push("no socials listed");
  registerEvidence(ev);
  persistSources(ev.map((e) => e.sourceId));
  return {
    pool: p.address, mint: p.baseMint, symbol: p.baseSymbol, name: p.baseName, image: p.baseImage, dex: p.dex,
    ageHours: p.createdAt ? (Date.now() - p.createdAt) / 3.6e6 : null, priceUsd: p.priceUsd, liquidityUsd: p.reserveUsd, fdvUsd: p.fdvUsd,
    volume1h: p.volume.h1, volume24h: p.volume.h24, change1h: p.change.h1, foundIn: p.foundIn,
    checks, score, coverage: +coverage.toFixed(2), grade, decision, reasons, redFlags: red, evidence: ev,
  };
}

export async function runLaunchRadar(opts: { runId?: string; maxAgeHours?: number; minLiquidityUsd?: number; limit?: number } = {}): Promise<RadarRun> {
  const runId = opts.runId ?? "radar_" + Date.now().toString(36);
  // Nothing is indexed seconds after launch: the freshest pools are minutes old, so an hour is the tightest useful window.
  const maxAge = Math.max(1, Math.ceil(opts.maxAgeHours ?? 48));
  const minLiq = Math.max(0, opts.minLiquidityUsd ?? 10_000);
  const analyst = PLAN_RANK[config.coingecko.plan] >= PLAN_RANK.analyst;
  const limit = opts.limit ?? (analyst ? 10 : 4);
  const run: RadarRun = { runId, startedAt: Date.now(), finishedAt: null, feeds: {}, candidates: 0, launches: [], gaps: [], summary: "" };
  const owner = currentOwner() ?? "";
  claimRun(runId, owner || null);
  latestByOwner.set(owner, run);
  if (latestByOwner.size > 2000) latestByOwner.delete(latestByOwner.keys().next().value!);
  bus.emitEvent({ agent: "system", runId, type: "status", text: "launch radar started", data: { state: "radar-start" } });
  bus.emitEvent({ agent: "scout", runId, type: "status", text: "sweeping new launches on CoinGecko", data: { state: "working" } });

  const byPool = new Map<string, FlatPool & { foundIn: string[] }>();
  const add = (name: string, res: any) => {
    if (!res?.ok) {
      run.gaps.push(`${name}: ${res?.error}`);
      return;
    }
    const inc = indexIncluded(res.data);
    const list: any[] = res.data?.data ?? [];
    run.feeds[name] = list.length;
    for (const raw of list) {
      if (raw.relationships?.network?.data?.id && raw.relationships.network.data.id !== "solana") continue;
      const f = flattenPool(raw, inc);
      if (!f.address || SKIP.has(f.baseMint)) continue;
      const ex = byPool.get(f.address);
      if (ex) ex.foundIn.push(name);
      else byPool.set(f.address, { ...f, foundIn: [name] });
    }
  };
  await agentContext.run({ agent: "scout", runId }, async () => {
    const jobs: [string, Promise<any>][] = [["new pools", CG.newPools()]];
    if (analyst) {
      jobs.push(["newest pools", CG.megafilter({ sort: "pool_created_at_desc", pool_created_hour_max: maxAge, reserve_in_usd_min: minLiq })]);
      jobs.push(["hot launches", CG.megafilter({ sort: "h1_trending", pool_created_hour_max: maxAge, reserve_in_usd_min: minLiq, tx_count_duration: "1h", tx_count_min: 50 })]);
    } else run.gaps.push("only the new pools feed was available this time");
    const res = await Promise.all(jobs.map(async ([n, pr]) => [n, await pr] as const));
    for (const [n, r] of res) add(n, r);
    // Newly listed coins on CoinGecko core that live on Solana
    if (analyst) {
      const nc = await CG.newCoins();
      if (nc.ok) {
        const ids: any[] = (nc.data ?? []).slice(0, 60);
        run.feeds["newly listed coins"] = ids.length;
      }
    }
  });
  const now = Date.now();
  const passes = (liq: number, age: number) => (p: FlatPool) => (p.reserveUsd ?? 0) >= liq && (!p.createdAt || (now - p.createdAt) / 3.6e6 <= age);
  let pool = [...byPool.values()].filter(passes(minLiq, maxAge));
  // Nothing passed: widen the window step by step instead of filing an empty report, and say so plainly.
  if (!pool.length && byPool.size) {
    const steps: [number, number][] = [[Math.min(minLiq, 5_000), Math.max(maxAge, 6)], [Math.min(minLiq, 2_000), Math.max(maxAge, 24)], [Math.min(minLiq, 1_000), Math.max(maxAge, 72)]];
    for (const [liq, age] of steps) {
      pool = [...byPool.values()].filter(passes(liq, age));
      if (pool.length) {
        run.relaxed = { minLiquidityUsd: liq, maxAgeHours: age };
        bus.emitEvent({ agent: "scout", runId, type: "thought", text: `nothing matched the exact rules, widening to pools under ${age}h old with at least $${liq.toLocaleString()} liquidity` });
        break;
      }
    }
  }
  // freshest and most active first; pools that show up in several feeds rank higher
  const fresh = (p: FlatPool) => (p.createdAt ? Math.max(0, 1 - (now - p.createdAt) / 3.6e6 / Math.max(maxAge, 1)) : 0);
  pool.sort((a, b) => b.foundIn.length - a.foundIn.length || fresh(b) * Math.log10(10 + (b.volume.h1 ?? 0)) - fresh(a) * Math.log10(10 + (a.volume.h1 ?? 0)));
  run.candidates = pool.length;
  bus.emitEvent({ agent: "scout", runId, type: "handoff", text: `${byPool.size} new pools found, ${pool.length} worth a closer look`, data: { state: "done", evidence: pool.length } });
  for (const id of ["sentinel", "flow", "chartist"] as const) bus.emitEvent({ agent: id, runId, type: "status", text: `deep screening ${Math.min(limit, pool.length)} launches`, data: { state: "working" } });

  for (const p of pool.slice(0, limit)) {
    const l = await deepScreen(p, runId);
    run.launches.push(l);
    bus.emitEvent({ agent: l.redFlags.length ? "sentinel" : "chartist", runId, type: "thought", text: `${l.symbol}: grade ${l.grade}, ${l.decision}${l.redFlags.length ? `, ${l.redFlags[0]}` : ""}` });
    bus.emitEvent({ agent: "scout", runId, type: "metric", text: `screened ${l.symbol}`, data: { kind: "launch", launch: { ...l, evidence: undefined } } });
  }
  for (const id of ["sentinel", "flow", "chartist"] as const) bus.emitEvent({ agent: id, runId, type: "handoff", text: `screened ${run.launches.length} launches`, data: { state: "done", evidence: run.launches.length } });
  // One token can trade in several pools. A trap seen in any pool condemns the token, so pools of
  // the same mint are merged: the most liquid pool is kept, carrying every red flag found anywhere.
  {
    const byMint = new Map<string, Launch[]>();
    for (const l of run.launches) byMint.set(l.mint, [...(byMint.get(l.mint) ?? []), l]);
    const merged: Launch[] = [];
    for (const group of byMint.values()) {
      const keep = [...group].sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0))[0];
      const flags = [...new Set(group.flatMap((g) => g.redFlags))];
      if (group.length > 1) {
        const others = group.filter((g) => g !== keep && g.redFlags.length);
        for (const o of others) for (const f of o.redFlags) if (!keep.redFlags.includes(f)) keep.reasons.unshift(`another pool of this token: ${f}`);
        keep.redFlags = flags;
        if (flags.length) {
          keep.decision = "avoid";
          keep.score = Math.min(keep.score, 25);
          keep.grade = keep.score >= 32 ? "D" : "F";
        }
        keep.foundIn = [...new Set(group.flatMap((g) => g.foundIn))];
      }
      merged.push(keep);
    }
    run.launches = merged;
    // different tokens using the same name: copycats are a common trick, so say it on each of them
    const bySym = new Map<string, Launch[]>();
    for (const l of run.launches) {
      const k = String(l.symbol).replace(/^\$/, "").toLowerCase();
      bySym.set(k, [...(bySym.get(k) ?? []), l]);
    }
    for (const group of bySym.values()) {
      if (group.length < 2) continue;
      for (const l of group) l.reasons.unshift(`${group.length} different tokens use the name ${String(l.symbol).replace(/^\$/, "")}, check the contract address (${l.mint.slice(0, 4)}…${l.mint.slice(-4)})`);
    }
  }
  run.launches.sort((a, b) => b.score - a.score);
  const best = run.launches.find((l) => l.decision === "research");
  const closest = run.launches[0];
  const widened = run.relaxed ? ` (rules widened to under ${run.relaxed.maxAgeHours}h and $${run.relaxed.minLiquidityUsd.toLocaleString()} liquidity)` : "";
  run.summary = !run.launches.length
    ? `${byPool.size} new pools seen, none matched even after widening the rules. Try again in a few minutes, new pools land constantly.`
    : best
      ? `${byPool.size} new pools seen, ${run.launches.length} researched in depth${widened}. Best: ${best.symbol}, grade ${best.grade}, ${best.score}/100.`
      : `${byPool.size} new pools seen, ${run.launches.length} researched in depth${widened}. None is strong enough to buy yet, closest is ${closest.symbol} at grade ${closest.grade}.`;
  const pick = best ?? closest ?? null;
  bus.emitEvent({ agent: "arbiter", runId, type: "verdict", text: run.summary, data: { kind: "radar-done", researched: run.launches.length, strong: !!best, best: pick ? { symbol: pick.symbol, name: pick.name, image: pick.image, grade: pick.grade, score: pick.score, mint: pick.mint } : null } });
  run.finishedAt = Date.now();
  // keep the last finished radar across restarts (without the heavy evidence)
  if (owner) kvSet(`latestRadar:${owner}`, { ...run, launches: run.launches.map((l) => ({ ...l, evidence: [] })) });
  audit("launch_radar", runId, { feeds: run.feeds, launches: run.launches.map((l) => ({ s: l.symbol, g: l.grade, d: l.decision })) });
  return run;
}
