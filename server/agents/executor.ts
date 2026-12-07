import { CG } from "../coingecko/endpoints.ts";
import { depthProbe, quote } from "../solana/jupiter.ts";
import { config, USDC_MINT } from "../config.ts";
import { derived, fromSource, type Evidence } from "../lineage.ts";
import { num, thought, type AgentReport, type RiskFlag } from "./types.ts";
import type { TradePlan } from "../ta/engine.ts";

export interface ExecutorDetails {
  refPrice: number | null;
  refSourceId: string | null;
  depth: Awaited<ReturnType<typeof depthProbe>>;
  gapBps: number | null;
  maxExecutableUsd: number | null;
  sizing: { recommendedUsd: number; basis: string[]; requiresApproval: boolean; riskUsdAtStop: number | null };
  actions: { blinkUrl: string; dialUrl: string; swapApi: string; squadsApi: string };
  sellTest: { status: "pass" | "warn" | "fail" | "unknown"; roundTripLossPct: number | null; usdBack: number | null; sizeUsd: number | null };
}

/** Executable-reality check: CoinGecko reference price vs Jupiter quotes at several sizes, then policy-bounded sizing. */
export async function executor(opts: { mint: string; decimals: number; plan: TradePlan | null; confidence: number; signalId: string }): Promise<Omit<AgentReport<ExecutorDetails>, "agent" | "ms" | "ok">> {
  const evidence: Evidence[] = [];
  const flags: RiskFlag[] = [];
  const gaps: string[] = [];
  const ref = await CG.onchainTokenPrice([opts.mint]);
  let refPrice: number | null = null;
  let refSourceId: string | null = null;
  if (ref.ok && ref.source) {
    const path = `data.attributes.token_prices.${opts.mint}`;
    const e = fromSource(ref.source, ref.data, path, "ref_price", "CoinGecko onchain reference price", "price");
    evidence.push(e);
    refPrice = num(e.value);
    refSourceId = ref.source.id;
  } else gaps.push(`reference price: ${ref.error}`);

  thought("executor", `probing Jupiter executable price at $50 / $250 / $1k / $5k`);
  const depth = await depthProbe(opts.mint, opts.decimals, refPrice);
  const first = depth.find((d) => d.effPriceUsd !== null);
  const gapBps = first?.gapBps ?? null;
  for (const d of depth) {
    if (d.sourceId && d.effPriceUsd !== null) evidence.push(derived(`jup_eff_${d.sizeUsd}`, `Jupiter effective price @ $${d.sizeUsd}`, d.effPriceUsd, "price", `$${d.sizeUsd} USDC ÷ quoted outAmount (route ${d.route.join("→") || "?"})`, d.sourceId));
    if (d.sourceId && d.gapBps !== null) evidence.push(derived(`jup_gap_${d.sizeUsd}`, `Trade price gap vs CoinGecko at $${d.sizeUsd}`, d.gapBps, "bps", "(effective − reference)/reference × 10⁴", d.sourceId, refSourceId ? [refSourceId] : []));
  }
  if (gapBps !== null && first?.sourceId) {
    const g = derived("jup_gap_bps", "Jupiter vs CoinGecko price gap", gapBps, "bps", "(effective − reference)/reference × 10⁴ at smallest probe", first.sourceId);
    evidence.push(g);
    if (Math.abs(gapBps) >= 50_000) flags.push({ code: "DRAINED", severity: "block", message: `A $${first.sizeUsd} buy would get almost no tokens: the pool has next to no liquidity left`, evidence: [g.id] });
    else if (Math.abs(gapBps) > config.risk.maxPriceGapBps) flags.push({ code: "PRICE_GAP", severity: "block", message: `Jupiter's real trade price is ${(Math.abs(gapBps) / 100).toFixed(2)}% away from CoinGecko's price, above your ${(config.risk.maxPriceGapBps / 100).toFixed(1)}% limit`, evidence: [g.id] });
  } else if (!first) {
    flags.push({ code: "NO_ROUTE", severity: "block", message: "No Jupiter route, token is not executable right now", evidence: [] });
  }
  // ── Sell test: can the tokens a $50 buy returns actually be sold back? ──
  // A honeypot or a hidden sell tax shows up here: no route back to USDC, or a round trip that loses far more than fees and impact.
  let sellTest: ExecutorDetails["sellTest"] = { status: "unknown", roundTripLossPct: null, usdBack: null, sizeUsd: null };
  if (first && first.outTokens && first.outTokens > 0) {
    thought("executor", `sell test: quoting a sale of the tokens a $${first.sizeUsd} buy returns`);
    const raw = BigInt(Math.floor(first.outTokens * 10 ** opts.decimals)).toString();
    const back = await quote(opts.mint, USDC_MINT, raw, 300);
    if (back.quote) {
      const usdBack = Number(back.quote.outAmount) / 1e6;
      const loss = (1 - usdBack / first.sizeUsd) * 100;
      sellTest = { status: loss > 25 ? "fail" : loss > 10 ? "warn" : "pass", roundTripLossPct: +loss.toFixed(2), usdBack: +usdBack.toFixed(2), sizeUsd: first.sizeUsd };
      const ev = derived("sell_test", "Sell test (buy then sell back)", `$${first.sizeUsd} in, $${usdBack.toFixed(2)} back, ${loss.toFixed(1)}% lost`, "text", "Jupiter quote to buy, then a quote to sell those exact tokens back to USDC; the round trip loss covers price impact, fees and any hidden sell tax", back.quote.source.id, first.sourceId ? [first.sourceId] : []);
      evidence.push(ev);
      if (sellTest.status === "fail") flags.push({ code: "SELL_TRAP", severity: "block", message: `Selling back loses ${loss.toFixed(0)}% on a $${first.sizeUsd} round trip, a sign of a sell tax or a trap`, evidence: [ev.id] });
      else if (sellTest.status === "warn") flags.push({ code: "SELL_COST", severity: "warn", message: `A $${first.sizeUsd} round trip loses ${loss.toFixed(1)}%, expensive to exit`, evidence: [ev.id] });
    } else {
      sellTest = { status: "fail", roundTripLossPct: null, usdBack: null, sizeUsd: first.sizeUsd };
      const ev = derived("sell_test", "Sell test (buy then sell back)", "no route to sell", "text", "Jupiter found a route to buy but none to sell the same tokens back to USDC", back.source?.id ?? first.sourceId ?? "", []);
      evidence.push(ev);
      flags.push({ code: "NO_SELL_ROUTE", severity: "block", message: "You could buy this token but Jupiter finds no way to sell it back", evidence: [ev.id] });
    }
  }

  const okSizes = depth.filter((d) => d.gapBps !== null && Math.abs(d.gapBps) <= config.risk.maxPriceImpactBps);
  const maxExecutableUsd = okSizes.length ? Math.max(...okSizes.map((d) => d.sizeUsd)) : null;
  if (maxExecutableUsd !== null && okSizes[0]?.sourceId) evidence.push(derived("max_exec_usd", `Largest tested size within ${(config.risk.maxPriceImpactBps / 100).toFixed(1)}% price impact`, maxExecutableUsd, "usd", "max probe size with |gap| ≤ policy impact", okSizes.at(-1)!.sourceId!));

  const sizing = computeSizing(maxExecutableUsd, opts.confidence, opts.plan);
  const size = sizing.recommendedUsd;
  const requiresApproval = sizing.requiresApproval;
  const base = config.publicBaseUrl.replace(/\/$/, "");
  const blinkUrl = `${base}/api/actions/trade?mint=${opts.mint}&signal=${opts.signalId}`;
  const actions = {
    blinkUrl,
    dialUrl: `https://dial.to/?action=solana-action:${encodeURIComponent(blinkUrl)}`,
    swapApi: `${base}/api/swap/build`,
    squadsApi: `${base}/api/squads/propose`,
  };
  const gapTxt = gapBps === null || gapBps === undefined ? "n/a" : `${(Math.abs(gapBps) / 100).toFixed(2)}% away`;
  const summary = refPrice === null ? "no CoinGecko reference price yet" : `CoinGecko price ${evidence[0]?.display} · Jupiter price ${gapTxt} · up to ${maxExecutableUsd ? "$" + maxExecutableUsd : "n/a"} tradable within your limits · test size $${size}${requiresApproval ? " (needs your approval)" : ""}`;
  return { summary, evidence, scores: {}, flags, gaps, details: { refPrice, refSourceId, depth, gapBps, maxExecutableUsd, sizing, actions, sellTest } };
}

/** Position size = min(policy cap, depth within impact policy) × confidence. Human approval above threshold. */
export function computeSizing(maxExecutableUsd: number | null, confidence: number, plan: TradePlan | null): ExecutorDetails["sizing"] {
  const basis: string[] = [`policy cap $${config.risk.maxPositionUsd}`];
  let size = config.risk.maxPositionUsd;
  if (maxExecutableUsd !== null && maxExecutableUsd < size) {
    size = maxExecutableUsd;
    basis.push(`depth-limited to $${maxExecutableUsd}`);
  }
  if (maxExecutableUsd === null) {
    size = 0;
    basis.push("no executable depth within policy");
  }
  size = Math.floor(size * Math.max(0.1, confidence));
  basis.push(`× confidence ${(confidence * 100).toFixed(0)}%`);
  return { recommendedUsd: size, basis, requiresApproval: size > config.risk.humanApprovalUsd, riskUsdAtStop: plan ? +(size * (plan.riskPct / 100)).toFixed(2) : null };
}
