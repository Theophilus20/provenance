/**
 * Full analysis: a structured, section by section report built directly from what every agent
 * measured. It does not depend on the AI model, so its depth and its numbers are exact whatever
 * model writes the memo. Each finding links to the evidence it comes from.
 */
import type { Evidence } from "../lineage.ts";
import type { RiskFlag } from "../agents/types.ts";

export type Tone = "ok" | "caution" | "danger" | "info";
export interface Finding {
  text: string;
  tone: Tone;
  evidence: string[];
}
export interface DeepSection {
  id: "safety" | "holders" | "exit" | "activity" | "chart" | "context" | "confidence";
  title: string;
  status: "ok" | "caution" | "danger" | "unknown";
  summary: string;
  findings: Finding[];
}

const usd = (n: number | null | undefined) => {
  if (n === null || n === undefined || !Number.isFinite(n)) return "n/a";
  const a = Math.abs(n), s = n < 0 ? "−" : "";
  return a >= 1e9 ? `${s}$${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${s}$${(a / 1e6).toFixed(2)}M` : a >= 1e3 ? `${s}$${(a / 1e3).toFixed(1)}K` : `${s}$${a.toFixed(2)}`;
};
const pct = (n: number | null | undefined, d = 1) => (n === null || n === undefined || !Number.isFinite(n) ? "n/a" : `${n < 0 ? "−" : ""}${Math.abs(n).toFixed(d)}%`);
const worst = (tones: Tone[]): DeepSection["status"] => (tones.includes("danger") ? "danger" : tones.includes("caution") ? "caution" : tones.some((t) => t === "ok") ? "ok" : "unknown");

export function buildDeepDive(args: {
  evidence: Evidence[];
  flags: RiskFlag[];
  gaps: string[];
  agents: Record<string, { details: any; scores: Record<string, number | null> } | undefined>;
  fusion: { verdict: string; confidence: number; composite: number; confidenceParts: Record<string, number>; safety: { key: string; label: string; proven: boolean; detail: string }[]; contributions: { family: string; score: number | null }[] };
  pool: { reserveUsd: number | null; volume: { h24?: number | null; h1?: number | null }; tx: any; createdAt?: number | null; change: { h1?: number | null; h24?: number | null }; dex?: string };
}): DeepSection[] {
  const { evidence, agents, fusion, pool } = args;
  const byKey = new Map<string, Evidence>();
  for (const e of evidence) byKey.set(e.key, e); // later entries win, like the page
  const id = (...keys: string[]) => keys.map((k) => byKey.get(k)?.id).filter(Boolean) as string[];
  const val = (k: string) => byKey.get(k)?.value ?? null;
  const flagOf = (code: string) => args.flags.find((f) => f.code === code);
  const sections: DeepSection[] = [];

  // ── 1. Safety and contract ──
  {
    const s = agents.sentinel?.details ?? {};
    const m = s.mint;
    const f: Finding[] = [];
    if (m) {
      f.push({ text: m.mintAuthority ? `Minting is still possible: the mint authority ${m.mintAuthority.slice(0, 4)}…${m.mintAuthority.slice(-4)} can create new tokens and dilute holders.` : "Minting is renounced onchain: no one can create more tokens.", tone: m.mintAuthority ? "danger" : "ok", evidence: id("rpc_mint_authority") });
      f.push({ text: m.freezeAuthority ? "A freeze authority is live: holders' tokens can be frozen." : "No freeze authority: nobody can freeze holders' tokens.", tone: m.freezeAuthority ? "danger" : "ok", evidence: id("rpc_freeze_authority") });
      const ext: string[] = (m.extensions ?? []).map((e: any) => e.name);
      if (m.program === "token-2022") f.push({ text: ext.length ? `Token-2022 with extensions: ${ext.join(", ")}.${m.permanentDelegate ? " A permanent delegate can move anyone's tokens." : ""}${m.transferFeeBps ? ` Every transfer is taxed ${(m.transferFeeBps / 100).toFixed(2)}%.` : ""}` : "Token-2022 program with no extensions that affect holders.", tone: m.permanentDelegate || m.defaultFrozen || (m.transferFeeBps ?? 0) > 500 ? "danger" : m.transferHookProgram || m.transferFeeBps ? "caution" : "ok", evidence: id("token2022_extensions", "token_program") });
    } else f.push({ text: "The mint account could not be read, so minting and freezing powers are unverified.", tone: "caution", evidence: [] });
    const hp = val("is_honeypot");
    f.push({ text: hp === true || hp === "true" ? "CoinGecko flags this token as a honeypot." : hp === false || hp === "false" ? "CoinGecko does not flag it as a honeypot." : "CoinGecko has no honeypot verdict yet; the sell test below is the stronger check.", tone: hp === true || hp === "true" ? "danger" : hp === false || hp === "false" ? "ok" : "info", evidence: id("is_honeypot") });
    if (s.gtScore !== null && s.gtScore !== undefined) f.push({ text: `Trust score ${Math.round(s.gtScore)}/100 from CoinGecko's onchain data.`, tone: s.gtScore < 30 ? "danger" : s.gtScore < 50 ? "caution" : "ok", evidence: id("gt_score") });
    for (const c of s.crossChecks ?? []) if (!c.consistent) f.push({ text: `CoinGecko and the chain disagree on ${String(c.field).replace("_", " ")}; the onchain value was used.`, tone: "caution", evidence: [] });
    const tones = f.map((x) => x.tone);
    sections.push({ id: "safety", title: "Safety and contract", status: worst(tones), summary: tones.includes("danger") ? "The contract gives someone power over holders." : tones.includes("caution") ? "No hard contract red flags, but some powers could not be verified." : "The contract gives no one power to mint, freeze or move holders' tokens.", findings: f });
  }

  // ── 2. Who holds the supply ──
  {
    const s = agents.sentinel?.details ?? {};
    const ha = s.holderAnalysis;
    const f: Finding[] = [];
    const count = val("holder_count");
    if (count !== null) f.push({ text: `${Number(count).toLocaleString("en-US")} wallets hold the token.`, tone: Number(count) < 100 ? "caution" : "info", evidence: id("holder_count") });
    if (ha) {
      if (ha.largestWallet) f.push({ text: `The largest personal wallet (${ha.largestWallet.address.slice(0, 4)}…${ha.largestWallet.address.slice(-4)}) holds ${pct(ha.largestWallet.pct)} of the supply${ha.largestWallet.pct >= 20 ? ", enough to crash the price by selling" : ha.largestWallet.pct >= 10 ? ", a large single position" : ""}.`, tone: ha.largestWallet.pct >= 20 ? "danger" : ha.largestWallet.pct >= 10 ? "caution" : "ok", evidence: id("largest_wallet_pct") });
      f.push({ text: `The 10 largest wallets hold ${pct(ha.top10WalletPct)} together; pools, curves and vaults hold another ${pct(ha.programPct)}.`, tone: ha.top10WalletPct >= 50 ? "danger" : ha.top10WalletPct > 35 ? "caution" : "ok", evidence: id("top10_pct", "program_held_pct") });
      const top = (ha.wallets ?? []).slice(0, 5).map((w: any) => `${w.address.slice(0, 4)}…${w.address.slice(-4)} ${pct(w.pct, 2)}`);
      if (top.length) f.push({ text: `Top wallets: ${top.join(", ")}.`, tone: "info", evidence: id("top10_pct") });
      const cl = (ha.lookalikeClusters ?? []).sort((a: any, b: any) => b.pct - a.pct)[0];
      if (cl) f.push({ text: `${cl.count} wallets hold almost identical balances (${pct(cl.pct)} together), a common sign of one buyer split across wallets.`, tone: cl.pct >= 15 ? "danger" : "caution", evidence: id("lookalike_wallets") });
    } else f.push({ text: "Holder balances could not be read from CoinGecko or the chain, so concentration is unknown.", tone: "caution", evidence: [] });
    const dev = val("dev_holding_pct");
    if (dev !== null) f.push({ text: `The developer wallet holds ${pct(Number(dev))}.`, tone: Number(dev) > 10 ? "caution" : "ok", evidence: id("dev_holding_pct") });
    const profit = val("holders_in_profit");
    if (profit !== null) f.push({ text: `${pct(Number(profit), 0)} of the top holders are sitting on unrealised profit${Number(profit) > 80 ? ", which can turn into heavy selling" : ""}.`, tone: Number(profit) > 80 ? "caution" : "info", evidence: id("holders_in_profit") });
    const growth = s.holders?.growth7dPct;
    if (growth !== null && growth !== undefined) f.push({ text: `Holder count changed ${pct(growth)} over 7 days.`, tone: growth < 0 ? "caution" : "ok", evidence: id("holder_growth_7d") });
    const tones = f.map((x) => x.tone);
    sections.push({ id: "holders", title: "Who holds the supply", status: worst(tones), summary: tones.includes("danger") ? "A small group controls enough supply to dump on buyers." : tones.includes("caution") ? "Ownership is somewhat concentrated or not fully verified." : "The supply is spread across many wallets.", findings: f });
  }

  // ── 3. Liquidity and getting out ──
  {
    const x = agents.executor?.details ?? {};
    const f: Finding[] = [];
    f.push({ text: `The pool holds ${usd(pool.reserveUsd)} of liquidity${(pool.reserveUsd ?? 0) < 25_000 ? ", too thin to exit a position safely" : ""}.`, tone: (pool.reserveUsd ?? 0) < 25_000 ? "danger" : (pool.reserveUsd ?? 0) < 100_000 ? "caution" : "ok", evidence: id("liquidity_usd") });
    const st = x.sellTest;
    if (st?.status && st.status !== "unknown") f.push({ text: st.roundTripLossPct === null ? "Sell test: Jupiter finds a way to buy but none to sell those tokens back. You could get stuck." : `Sell test: buying for $${st.sizeUsd} and selling straight back returns $${st.usdBack}, a ${pct(st.roundTripLossPct)} round trip cost${st.status === "fail" ? ", far above normal fees and impact" : ""}.`, tone: st.status === "fail" ? "danger" : st.status === "warn" ? "caution" : "ok", evidence: id("sell_test") });
    else f.push({ text: "No buy quote was available to run a sell test.", tone: "caution", evidence: [] });
    for (const d of (x.depth ?? []).filter((p: any) => p.gapBps !== null)) f.push({ text: `A $${d.sizeUsd.toLocaleString("en-US")} buy fills ${Math.abs(d.gapBps) >= 100_000 ? "more than 1,000%" : pct(Math.abs(d.gapBps) / 100, 2)} ${d.gapBps >= 0 ? "above" : "below"} CoinGecko's price.`, tone: Math.abs(d.gapBps) > 300 ? "danger" : Math.abs(d.gapBps) > 150 ? "caution" : "ok", evidence: id(`jup_gap_${d.sizeUsd}`) });
    if (x.maxExecutableUsd) f.push({ text: `The largest tested size within your price impact limit is ${usd(x.maxExecutableUsd)}.`, tone: "info", evidence: id("max_exec_usd") });
    const removed = val("liq_removed_recent");
    if (removed !== null && Number(removed) > 0) f.push({ text: `${usd(Number(removed))} of liquidity was removed in recent events.`, tone: pool.reserveUsd && Number(removed) > pool.reserveUsd * 0.3 ? "danger" : "caution", evidence: id("liq_removed_recent") });
    const tones = f.map((y) => y.tone);
    sections.push({ id: "exit", title: "Liquidity and getting out", status: worst(tones), summary: tones.includes("danger") ? "Getting out could be impossible or very costly." : tones.includes("caution") ? "You can exit, but at a cost or with limited size." : "Buying and selling back works at a normal cost.", findings: f });
  }

  // ── 4. Trading activity ──
  {
    const fl = agents.flow?.details ?? {};
    const f: Finding[] = [];
    const b24 = pool.tx?.h24?.buyers ?? null, s24 = pool.tx?.h24?.sellers ?? null;
    if (b24 !== null && s24 !== null) f.push({ text: `${s24.toLocaleString("en-US")} wallets sold against ${b24.toLocaleString("en-US")} that bought in 24 hours${b24 >= 50 && s24 / Math.max(1, b24) < 0.06 ? ": almost nobody is selling, a classic trap pattern" : b24 >= 50 && s24 / Math.max(1, b24) < 0.15 ? ": fewer sellers than a healthy market" : ""}.`, tone: b24 >= 50 && s24 / Math.max(1, b24) < 0.06 ? "danger" : b24 >= 50 && s24 / Math.max(1, b24) < 0.15 ? "caution" : "ok", evidence: id("seller_ratio_24h", "buyers_1h", "sellers_1h") });
    if (pool.volume?.h24 !== undefined && pool.volume.h24 !== null) f.push({ text: `24h volume ${usd(pool.volume.h24)}${pool.reserveUsd ? `, ${(pool.volume.h24 / Math.max(1, pool.reserveUsd)).toFixed(1)}× the pool's liquidity` : ""}${pool.reserveUsd && pool.volume.h24 / Math.max(1, pool.reserveUsd) > 20 ? " (unusually high turnover, possibly wash trading)" : ""}.`, tone: pool.reserveUsd && pool.volume.h24 / Math.max(1, pool.reserveUsd) > 20 ? "caution" : "info", evidence: id("volume_24h", "turnover") });
    const br = val("buy_ratio_1h");
    if (br !== null) f.push({ text: `Buys make up ${pct(Number(br) > 1 ? Number(br) : Number(br) * 100, 0)} of trades in the last hour.`, tone: "info", evidence: id("buy_ratio_1h") });
    if (fl.volAccel !== null && fl.volAccel !== undefined) f.push({ text: `The last hour's volume runs at ${fl.volAccel.toFixed(2)}× the 24h average pace.`, tone: "info", evidence: id("vol_accel") });
    if (fl.tape?.n) f.push({ text: `Across the last ${fl.tape.n} trades, net buying is ${usd(fl.tape.netUsd)}${fl.tape.whales?.length ? ` with ${fl.tape.whales.length} whale-sized trades` : ""}.`, tone: "info", evidence: id("tape_net_usd", "tape_whales") });
    if (pool.change?.h24 !== undefined && pool.change.h24 !== null) f.push({ text: `Price change: ${pct(pool.change.h1 ?? null)} in 1 hour, ${pct(pool.change.h24)} in 24 hours.`, tone: "info", evidence: id("chg_1h", "chg_24h") });
    const tones = f.map((y) => y.tone);
    sections.push({ id: "activity", title: "Trading activity", status: worst(tones), summary: tones.includes("danger") ? "The trading pattern looks engineered rather than organic." : tones.includes("caution") ? "Activity is real but shows warning signs." : "Buying and selling look organic.", findings: f });
  }

  // ── 5. Chart ──
  {
    const ch = agents.chartist?.details ?? {};
    const f: Finding[] = [];
    const rds: any[] = ch.readings ?? [];
    if (!rds.length) f.push({ text: "There is not enough price history to read a chart yet.", tone: "caution", evidence: [] });
    for (const r of rds) f.push({ text: `${r.tf}: ${r.bias} (score ${r.score >= 0 ? "+" : "−"}${Math.abs(r.score).toFixed(2)}), ${r.desk?.regime ?? "unknown"} market, ${r.trend?.emaStack?.replace(/ \(.*\)/, "") ?? "mixed"}, RSI ${r.indicators?.rsi?.toFixed?.(0) ?? "n/a"}${r.bars < 60 ? `, early read from ${r.bars} candles` : ""}.`, tone: r.score > 0.15 ? "ok" : r.score < -0.15 ? "caution" : "info", evidence: id(`ta_score_${r.tf}`, `rsi_${r.tf}`) });
    if (ch.confluence) f.push({ text: `Across timeframes the chart is ${ch.confluence.bias} (${(ch.confluence.agreement * 100).toFixed(0)}% of timeframes agree)${ch.confluence.fightingHigherTimeframe?.length ? `; ${ch.confluence.fightingHigherTimeframe.join(" and ")} go against the ${ch.confluence.higherTimeframe?.tf} trend and count half` : ""}.`, tone: "info", evidence: id("ta_confluence") });
    const primary = rds.find((r) => r.tf === ch.primaryTf) ?? rds[0];
    for (const s of (primary?.desk?.active ?? []).slice(0, 3)) f.push({ text: `${s.name} is ${s.dir > 0 ? "pointing up" : "pointing down"} on the ${primary.tf} chart: ${s.verdict}.`, tone: s.n >= 8 && s.expectancyR > 0.05 ? (s.dir > 0 ? "ok" : "caution") : "info", evidence: id(`strat_${primary.tf}_${s.id}`) });
    if (ch.plan) f.push({ text: `If you trade it: stop ${ch.plan.stopBasis}, first target at ${ch.plan.targets?.[0]?.r ?? "n/a"}R, risking ${pct(ch.plan.riskPct, 2)} of the entry price.`, tone: "info", evidence: [] });
    sections.push({ id: "chart", title: "Chart", status: !rds.length ? "unknown" : rds.some((r) => r.score < -0.15) && !rds.some((r) => r.score > 0.15) ? "caution" : "ok", summary: !rds.length ? "Too new to read." : `${ch.confluence?.bias ?? "mixed"} across ${rds.length} timeframe${rds.length === 1 ? "" : "s"}.`, findings: f });
  }

  // ── 6. Market context ──
  {
    const n = agents.narrative?.details ?? {};
    const f: Finding[] = [];
    if (n.market?.solChg24h !== null && n.market?.solChg24h !== undefined) f.push({ text: `SOL moved ${pct(n.market.solChg24h)} in 24 hours; the whole crypto market ${pct(n.market.mcapChg24h)}.`, tone: "info", evidence: id("sol_chg_24h", "global_mcap_chg") });
    if (n.market?.fearGreed?.value !== null && n.market?.fearGreed?.value !== undefined) f.push({ text: `Market mood (Fear & Greed): ${n.market.fearGreed.value}${n.market.fearGreed.label ? `, ${String(n.market.fearGreed.label).toLowerCase()}` : ""}.`, tone: "info", evidence: id("fear_greed") });
    if (n.relative?.vsSolPct !== null && n.relative?.vsSolPct !== undefined) f.push({ text: `The token ${n.relative.vsSolPct >= 0 ? "outperformed" : "underperformed"} SOL by ${pct(Math.abs(n.relative.vsSolPct))} over 24 hours.`, tone: "info", evidence: id("rs_vs_sol") });
    f.push({ text: n.coingeckoId ? `Listed on CoinGecko${n.coin?.rank ? `, market cap rank ${n.coin.rank}` : ""}.` : "Not listed on CoinGecko yet, so there is no curated project profile.", tone: n.coingeckoId ? "ok" : "info", evidence: id("mcap_rank") });
    f.push({ text: n.trending?.isTrending ? `On CoinGecko's trending list at #${n.trending.rank}.` : "Not on CoinGecko's trending list.", tone: "info", evidence: id("cg_trending") });
    if (n.category?.name) f.push({ text: `Category ${n.category.name} moved ${pct(n.category.chg24h)} in 24 hours.`, tone: "info", evidence: id("category_chg_24h") });
    if ((n.news ?? []).length) f.push({ text: `Latest related news: “${n.news[0].title}”.`, tone: "info", evidence: id("news_mentions") });
    sections.push({ id: "context", title: "Market context", status: "ok", summary: n.market?.fearGreed?.value !== null && n.market?.fearGreed?.value !== undefined ? `Market mood ${n.market.fearGreed.value}/100; SOL ${pct(n.market.solChg24h)} today.` : "Background conditions for the trade.", findings: f });
  }

  // ── 7. Confidence and gaps ──
  {
    const cp = fusion.confidenceParts ?? {};
    const proven = fusion.safety.filter((s) => s.proven).length;
    const missing = fusion.contributions.filter((c) => c.score === null).map((c) => (c.family === "relative" ? "relative strength" : c.family));
    const f: Finding[] = [
      { text: `Confidence ${(fusion.confidence * 100).toFixed(0)}%: ${((cp.coverage ?? 0) * 100).toFixed(0)}% of the checks had data, ${((cp.agreement ?? 0) * 100).toFixed(0)}% of the evidence points the same way, and ${proven} of ${fusion.safety.length} safety checks are proven.`, tone: fusion.confidence >= 0.45 ? "ok" : "caution", evidence: [] },
    ];
    for (const s of fusion.safety.filter((x) => !x.proven)) f.push({ text: `Not proven: ${s.label.toLowerCase()} (${s.detail}).`, tone: "caution", evidence: [] });
    if (missing.length) f.push({ text: `No data yet for ${missing.join(", ")}${missing.some((m) => ["trend", "momentum", "structure"].includes(m)) ? ", usually because the token is too new for a chart" : ""}.`, tone: "caution", evidence: [] });
    for (const g of args.gaps.slice(0, 6)) f.push({ text: `Missing: ${g.replace(/^OHLCV (\w+): only (\d+) candles?.*/, "$1 chart, only $2 candles so far").replace(/:.*requires.*$/, " not available")}.`, tone: "info", evidence: [] });
    sections.push({ id: "confidence", title: "Confidence and data gaps", status: fusion.confidence >= 0.45 && proven === fusion.safety.length ? "ok" : "caution", summary: `${proven} of ${fusion.safety.length} safety checks proven, confidence ${(fusion.confidence * 100).toFixed(0)}%.`, findings: f });
  }
  return sections;
}
