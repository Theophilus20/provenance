import { CG } from "../coingecko/endpoints.ts";
import { getMintState, getLargestHolders, getLargestOwners, getAllHolders } from "../solana/rpc.ts";
import { derived, fromSource, type Evidence } from "../lineage.ts";
import { config } from "../config.ts";
import { analyzeHolders, type HolderAnalysis } from "./holders.ts";
import { clamp, num, thought, type AgentReport, type RiskFlag } from "./types.ts";

export interface SentinelDetails {
  gtScore: number | null;
  gtDetails: Record<string, number> | null;
  holders: { count: number | null; top10Pct: number | null; distribution: Record<string, string> | null; growth7dPct: number | null };
  topHolders: { rank: number; address: string; label: string | null; pct: number | null; valueUsd: number | null; unrealizedPnlUsd: number | null }[];
  mint: Awaited<ReturnType<typeof getMintState>>["state"];
  rpcTop10Pct: number | null;
  devHoldingPct: number | null;
  launchpad: any;
  liquidityEvents: { kind: string; usd: number | null; t: string }[];
  crossChecks: { field: string; coingecko: unknown; onchain: unknown; consistent: boolean }[];
  /** balances split into personal wallets and program accounts (pools, curves, vaults) */
  holderAnalysis: HolderAnalysis | null;
}

const truthy = (v: unknown) => v !== null && v !== undefined && v !== "" && v !== "no" && v !== false && v !== "false" && v !== "null";

export async function sentinel(mint: string, pool: string | null, supplyHint: number | null = null): Promise<Omit<AgentReport<SentinelDetails>, "agent" | "ms" | "ok">> {
  const evidence: Evidence[] = [];
  const flags: RiskFlag[] = [];
  const gaps: string[] = [];
  const [info, rpcMint, rpcLargest, top, hchart, liq] = await Promise.all([
    CG.tokenInfo(mint),
    getMintState(mint),
    getLargestHolders(mint),
    CG.topHolders(mint),
    CG.holdersChart(mint, "30"),
    pool ? CG.liquidityEvents(pool) : Promise.resolve(null),
  ]);

  const d: SentinelDetails = { gtScore: null, gtDetails: null, holders: { count: null, top10Pct: null, distribution: null, growth7dPct: null }, topHolders: [], mint: null, rpcTop10Pct: null, devHoldingPct: null, launchpad: null, liquidityEvents: [], crossChecks: [], holderAnalysis: null };
  const flag = (code: string, severity: RiskFlag["severity"], message: string, ev: Evidence[]) => flags.push({ code, severity, message, evidence: ev.map((e) => e.id) });

  // ── CoinGecko token info (GT score, authorities, holders distribution) ──
  let cgMintAuth: unknown = undefined, cgFreezeAuth: unknown = undefined;
  if (info.ok && info.source) {
    const a = info.data?.data?.attributes ?? {};
    const P = "data.attributes.";
    const gt = fromSource(info.source, info.data, P + "gt_score", "gt_score", "GeckoTerminal trust score", "score");
    evidence.push(gt);
    d.gtScore = num(a.gt_score);
    d.gtDetails = a.gt_score_details ?? null;
    cgMintAuth = a.mint_authority;
    cgFreezeAuth = a.freeze_authority;
    evidence.push(fromSource(info.source, info.data, P + "mint_authority", "cg_mint_authority", "Mint authority (CoinGecko)", "text"));
    evidence.push(fromSource(info.source, info.data, P + "freeze_authority", "cg_freeze_authority", "Freeze authority (CoinGecko)", "text"));
    const hp = fromSource(info.source, info.data, P + "is_honeypot", "is_honeypot", "Honeypot check", "text");
    evidence.push(hp);
    if (a.is_honeypot === true || a.is_honeypot === "true") flag("HONEYPOT", "block", "CoinGecko flags this token as a honeypot", [hp]);
    const hc = fromSource(info.source, info.data, P + "holders.count", "holder_count", "Holder count", "count");
    evidence.push(hc);
    d.holders.count = num(a.holders?.count);
    d.holders.distribution = a.holders?.distribution_percentage ?? null;
    const t10 = fromSource(info.source, info.data, P + "holders.distribution_percentage.top_10", "top10_pct", "Top 10 holders share", "pct");
    evidence.push(t10);
    d.holders.top10Pct = num(a.holders?.distribution_percentage?.top_10);
    if (d.holders.top10Pct !== null && d.holders.top10Pct > config.risk.maxTop10Pct) flag("CONCENTRATION", "warn", `Top 10 holders own ${d.holders.top10Pct.toFixed(1)}% (> ${config.risk.maxTop10Pct}% policy)`, [t10]);
    if (a.developer_holding_percentage !== undefined && a.developer_holding_percentage !== null) {
      const dev = fromSource(info.source, info.data, P + "developer_holding_percentage", "dev_holding_pct", "Developer holding", "pct");
      evidence.push(dev);
      d.devHoldingPct = num(a.developer_holding_percentage);
      if (d.devHoldingPct !== null && d.devHoldingPct > 10) flag("DEV_HOLDING", "warn", `Developer wallet holds ${d.devHoldingPct.toFixed(1)}% of supply`, [dev]);
    }
    if (a.launchpad_details) {
      d.launchpad = a.launchpad_details;
      evidence.push(fromSource(info.source, info.data, P + "launchpad_details.graduation_percentage", "launchpad_graduation", "Launchpad graduation", "pct"));
      if (a.launchpad_details.completed === false) flag("BONDING_CURVE", "warn", "Token is still on a launchpad bonding curve (not graduated)", []);
    }
    evidence.push(fromSource(info.source, info.data, P + "gt_verified", "gt_verified", "Verified on CoinGecko", "bool"));
    if (d.gtScore !== null && d.gtScore < 30) flag("LOW_GT_SCORE", "warn", `low CoinGecko trust score, ${d.gtScore.toFixed(0)}/100`, [gt]);
  } else gaps.push(`token info: ${info.error}`);

  // ── Onchain truth: decode the mint account directly ──
  if (rpcMint.state) {
    const s = rpcMint.state;
    d.mint = s;
    const sid = rpcMint.source.id;
    const ma = derived("rpc_mint_authority", "Mint authority (onchain)", s.mintAuthority ?? "none", "text", "decoded from mint account bytes [0..36]", sid);
    const fa = derived("rpc_freeze_authority", "Freeze authority (onchain)", s.freezeAuthority ?? "none", "text", "decoded from mint account bytes [46..82]", sid);
    const prog = derived("token_program", "Token program", s.program, "text", "account owner", sid);
    const sup = derived("supply", "Total supply", s.supply, "count", `supply u64 / 10^${s.decimals}`, sid);
    evidence.push(ma, fa, prog, sup);
    if (s.mintAuthority) flag("MINT_AUTHORITY", "block", `Mint authority is live onchain (${s.mintAuthority.slice(0, 4)}…${s.mintAuthority.slice(-4)}), supply can be inflated`, [ma]);
    if (s.freezeAuthority) flag("FREEZE_AUTHORITY", "block", `Freeze authority is live onchain, holders can be frozen`, [fa]);
    if (s.extensions.length) {
      const ex = derived("token2022_extensions", "Token-2022 extensions", s.extensions.map((e) => e.name).join(", "), "text", "TLV decode of mint account after byte 166", sid);
      evidence.push(ex);
      if (s.permanentDelegate) flag("PERMANENT_DELEGATE", "block", "Permanent delegate can move any holder's tokens", [ex]);
      if (s.defaultFrozen) flag("DEFAULT_FROZEN", "block", "New token accounts are frozen by default", [ex]);
      if (s.paused) flag("PAUSED", "block", "Token transfers are paused", [ex]);
      if (s.transferHookProgram) flag("TRANSFER_HOOK", "warn", `Transfer hook program ${s.transferHookProgram.slice(0, 6)}… runs on every transfer`, [ex]);
      if (s.transferFeeBps && s.transferFeeBps > 0) flag("TRANSFER_FEE", s.transferFeeBps > 500 ? "block" : "warn", `Transfer fee ${(s.transferFeeBps / 100).toFixed(2)}% on every transfer`, [ex]);
    }
    // cross-source consistency (fail closed on disagreement)
    if (cgMintAuth !== undefined) {
      const consistent = truthy(cgMintAuth) === Boolean(s.mintAuthority);
      d.crossChecks.push({ field: "mint_authority", coingecko: cgMintAuth, onchain: s.mintAuthority, consistent });
      if (!consistent) flag("XCHECK_MINT", "warn", `CoinGecko (${String(cgMintAuth)}) and onchain (${s.mintAuthority ?? "none"}) disagree on mint authority, using onchain`, [ma]);
    }
    if (cgFreezeAuth !== undefined) {
      const consistent = truthy(cgFreezeAuth) === Boolean(s.freezeAuthority);
      d.crossChecks.push({ field: "freeze_authority", coingecko: cgFreezeAuth, onchain: s.freezeAuthority, consistent });
      if (!consistent) flag("XCHECK_FREEZE", "warn", `CoinGecko and onchain disagree on freeze authority, using onchain`, [fa]);
    }
    thought("sentinel", `mint decoded: ${s.program}, mint auth ${s.mintAuthority ? "LIVE" : "renounced"}, freeze ${s.freezeAuthority ? "LIVE" : "none"}, ${s.extensions.length} extensions`);
    if (rpcLargest.data && s.supply > 0) {
      const top10 = rpcLargest.data.slice(0, 10).reduce((a, x) => a + (x.uiAmount ?? 0), 0);
      d.rpcTop10Pct = (top10 / s.supply) * 100;
      evidence.push(derived("rpc_top10_pct", "Top 10 token accounts (onchain, incl. LP vaults)", d.rpcTop10Pct, "pct", "Σ getTokenLargestAccounts[0..10] / supply", rpcLargest.source.id));
    }
  } else gaps.push(`onchain mint: ${rpcMint.error}`);

  // ── Top holders with PnL (Analyst) ──
  let holderRows: { address: string; amount: number; label: string | null }[] = [];
  if (top.ok && top.source) {
    const hs: any[] = top.data?.data?.attributes?.holders ?? [];
    d.topHolders = hs.slice(0, 20).map((h) => ({ rank: h.rank, address: h.address, label: h.label ?? null, pct: num(h.percentage), valueUsd: num(h.value), unrealizedPnlUsd: num(h.unrealized_pnl_usd) }));
    holderRows = hs.map((h) => ({ address: String(h.address), amount: Number(h.amount), label: h.label ?? null })).filter((h) => Number.isFinite(h.amount));
    if (hs[0]) evidence.push(fromSource(top.source, top.data, "data.attributes.holders[0].percentage", "top1_pct", `Largest holder share${hs[0].label ? ` (${hs[0].label})` : ""}`, "pct"));
    const inProfit = hs.filter((h) => num(h.unrealized_pnl_usd) !== null);
    if (inProfit.length >= 5) {
      const profitable = inProfit.filter((h) => (num(h.unrealized_pnl_usd) ?? 0) > 0).length;
      evidence.push(derived("holders_in_profit", "Top holders in unrealized profit", (profitable / inProfit.length) * 100, "pct", `count(unrealized_pnl_usd > 0) / ${inProfit.length} top holders`, top.source.id));
    }
  } else gaps.push(`top holders: ${top.error}`);

  // ── Holder concentration from raw balances: wallets vs program accounts ──
  {
    const supply = d.mint?.supply ?? (supplyHint && supplyHint > 0 ? supplyHint : 0);
    let ha: HolderAnalysis | null = null;
    let sid: string | null = null;
    if (holderRows.length && supply > 0 && top.source) {
      ha = analyzeHolders(holderRows, supply, "coingecko");
      sid = top.source.id;
    }
    // deep onchain fallback: scan every token account of the mint (fine for new and small tokens,
    // skipped for huge ones where CoinGecko already has the data)
    if ((!ha || d.holders.count === null) && d.mint && supply > 0 && (d.holders.count === null || d.holders.count < 50_000)) {
      thought("sentinel", "CoinGecko has no full holder data yet, reading every token account onchain");
      const all = await getAllHolders(mint, d.mint.program, d.mint.decimals);
      if (all.data) {
        if (d.holders.count === null) {
          d.holders.count = all.data.holders.length;
          const k = evidence.findIndex((e) => e.key === "holder_count");
          if (k >= 0) evidence.splice(k, 1);
          evidence.push(derived("holder_count", "Holder count", all.data.holders.length, "count", `wallets with a non zero balance among ${all.data.accounts} token accounts read onchain`, all.source.id));
        }
        if (!ha) {
          ha = analyzeHolders(all.data.holders.map((h) => ({ address: h.owner, amount: h.amount })), supply, "onchain");
          sid = all.source.id;
        }
      } else gaps.push(`onchain holder scan: ${all.error}`);
    }
    if (!ha && rpcLargest.data?.length && supply > 0 && rpcLargest.source) {
      // onchain fallback: largest token accounts, owners resolved from the account data
      const owned = await getLargestOwners(rpcLargest.data.map((x) => x.account)).catch(() => null);
      if (owned) {
        ha = analyzeHolders(rpcLargest.data.map((x, i) => ({ address: owned[i] ?? x.account, amount: Number(x.uiAmount ?? 0) })), supply, "onchain");
        sid = rpcLargest.source.id;
      }
    }
    d.holderAnalysis = ha;
    if (ha && sid) {
      const how = ha.source === "coingecko" ? "balances from CoinGecko's top holder list divided by the onchain supply" : "token account balances read onchain, owners resolved from account data";
      const t10 = derived("top10_pct", "Top 10 wallets share", ha.top10WalletPct, "pct", `${how}; pools, curves and vaults (program owned addresses) left out`, sid);
      const k = evidence.findIndex((e) => e.key === "top10_pct");
      if (k >= 0) evidence.splice(k, 1);
      evidence.push(t10);
      d.holders.top10Pct = ha.top10WalletPct;
      const prog = derived("program_held_pct", "Held by pools and programs", ha.programPct, "pct", "share of supply in program owned addresses (pools, bonding curves, vaults)", sid);
      evidence.push(prog);
      if (ha.largestWallet) {
        const lw = derived("largest_wallet_pct", "Largest single wallet", ha.largestWallet.pct, "pct", `${ha.largestWallet.address.slice(0, 4)}…${ha.largestWallet.address.slice(-4)}, a personal wallet (on curve), not a pool`, sid);
        evidence.push(lw);
        if (ha.largestWallet.pct >= 20) flag("WHALE_WALLET", "block", `One wallet holds ${ha.largestWallet.pct.toFixed(1)}% of the supply and can dump it on buyers`, [lw]);
        else if (ha.largestWallet.pct >= 10) flag("WHALE_WALLET", "warn", `One wallet holds ${ha.largestWallet.pct.toFixed(1)}% of the supply`, [lw]);
      }
      if (ha.top10WalletPct >= 50) flag("CONCENTRATION", "block", `The 10 largest wallets hold ${ha.top10WalletPct.toFixed(1)}% of the supply`, [t10]);
      else if (ha.top10WalletPct > Math.min(35, config.risk.maxTop10Pct)) flag("CONCENTRATION", "warn", `The 10 largest wallets hold ${ha.top10WalletPct.toFixed(1)}% of the supply`, [t10]);
      const cl = ha.lookalikeClusters.sort((x, y) => y.pct - x.pct)[0];
      if (cl && cl.pct >= 5) {
        const ce = derived("lookalike_wallets", "Wallets with matching balances", `${cl.count} wallets, ${cl.pct.toFixed(1)}% together`, "text", "top wallets whose balances match within 0.5%, a common sign of one buyer split across many wallets", sid);
        evidence.push(ce);
        flag("BUNDLED_WALLETS", cl.pct >= 15 ? "block" : "warn", `${cl.count} wallets hold matching balances (${cl.pct.toFixed(1)}% together), likely one buyer split across wallets`, [ce]);
      }
      thought("sentinel", `holders: top 10 wallets ${ha.top10WalletPct.toFixed(1)}%, largest wallet ${ha.largestWallet ? ha.largestWallet.pct.toFixed(1) + "%" : "n/a"}, pools and programs ${ha.programPct.toFixed(1)}%`);
    } else gaps.push("holders: could not read holder balances from CoinGecko or onchain");
  }

  // ── Holder growth (Analyst) ──
  if (hchart.ok && hchart.source) {
    const pts: any[] = hchart.data?.data?.attributes?.token_holders_list ?? hchart.data?.data?.attributes?.holders_list ?? [];
    if (pts.length > 7) {
      const lastPt = num(pts.at(-1)?.[1]), wk = num(pts.at(-8)?.[1]);
      if (lastPt && wk) {
        d.holders.growth7dPct = ((lastPt - wk) / wk) * 100;
        evidence.push(derived("holder_growth_7d", "Holder growth (7d)", d.holders.growth7dPct, "pct", "(holders_now − holders_7d_ago)/holders_7d_ago from holders_chart", hchart.source.id));
      }
    }
  } else gaps.push(`holders chart: ${hchart.error}`);

  // ── Liquidity add/remove events (Analyst) ──
  if (liq && liq.ok && liq.source) {
    const evs: any[] = liq.data?.data ?? [];
    d.liquidityEvents = evs.slice(0, 15).map((e) => ({ kind: e.attributes?.kind ?? e.attributes?.event_type ?? "?", usd: num(e.attributes?.volume_in_usd ?? e.attributes?.amount_in_usd), t: e.attributes?.block_timestamp }));
    const removedUsd = d.liquidityEvents.filter((e) => /remove|burn|withdraw/i.test(e.kind)).reduce((s, e) => s + (e.usd ?? 0), 0);
    if (d.liquidityEvents.length) evidence.push(derived("liq_removed_recent", "Liquidity removed (recent events)", removedUsd, "usd", `Σ remove events in last ${d.liquidityEvents.length} liquidity events`, liq.source.id));
  } else if (liq) gaps.push(`liquidity events: ${liq.error}`);

  // ── scores ──
  let security: number | null = null;
  if (d.mint || d.gtScore !== null) {
    let s = d.gtScore !== null ? (d.gtScore - 50) / 50 : 0;
    if (d.mint?.mintAuthority) s -= 0.8;
    if (d.mint?.freezeAuthority) s -= 0.6;
    if (d.mint?.permanentDelegate) s -= 1;
    if (d.mint?.transferHookProgram) s -= 0.3;
    if (d.mint && !d.mint.mintAuthority && !d.mint.freezeAuthority) s += 0.3;
    security = clamp(s);
  }
  let holders: number | null = null;
  if (d.holders.top10Pct !== null || d.holders.growth7dPct !== null) {
    let h = 0;
    if (d.holders.top10Pct !== null) h += clamp((40 - d.holders.top10Pct) / 30) * 0.6;
    if (d.holders.growth7dPct !== null) h += clamp(d.holders.growth7dPct / 15) * 0.4;
    if (d.devHoldingPct !== null) h -= clamp(d.devHoldingPct / 20, 0, 1) * 0.3;
    holders = clamp(h);
  }
  const blocks = flags.filter((f) => f.severity === "block").length;
  const summary = `trust score ${d.gtScore === null ? "n/a" : Math.round(d.gtScore) + "/100"} · minting ${d.mint ? (d.mint.mintAuthority ? "still open" : "renounced") : "unknown"} · freezing ${d.mint ? (d.mint.freezeAuthority ? "still possible" : "none") : "unknown"} · top 10 hold ${d.holders.top10Pct?.toFixed(1) ?? "n/a"}% · ${blocks ? `${blocks} deal breaker${blocks === 1 ? "" : "s"}` : "no deal breakers"}`;
  return { summary, evidence, scores: { security, holders }, flags, gaps, details: d };
}
