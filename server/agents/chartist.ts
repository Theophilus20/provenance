import { CG } from "../coingecko/endpoints.ts";
import { readChart, confluence, tradePlan, toCandles, TIMEFRAMES, type TF, type ChartReading } from "../ta/engine.ts";
import { derived, fromSource, type Evidence } from "../lineage.ts";
import { thought, type AgentReport } from "./types.ts";

export interface ChartistDetails {
  readings: ChartReading[];
  confluence: ReturnType<typeof confluence>;
  plan: ReturnType<typeof tradePlan> | null;
  primaryTf: TF | null;
  sourceByTf: Record<string, string>;
}

/** Reads the chart across six timeframes from GeckoTerminal pool OHLCV, point in time. */
export async function chartist(pool: string, tfs: TF[] = ["5m", "15m", "1h", "4h", "1d"]): Promise<Omit<AgentReport<ChartistDetails>, "agent" | "ms" | "ok">> {
  const evidence: Evidence[] = [];
  const gaps: string[] = [];
  const readings: ChartReading[] = [];
  const sourceByTf: Record<string, string> = {};

  const fetchTf = async (tf: TF) => {
    const spec = TIMEFRAMES[tf];
    const res = await CG.poolOhlcv(pool, spec.timeframe, spec.aggregate);
    return { tf, res };
  };
  const results = await Promise.all(tfs.map(fetchTf));
  // brand new pools: when the 5m chart is too short to read, drop to the 1m chart so young tokens still get a real read
  const five = results.find((r) => r.tf === "5m");
  const fiveLen: number = five?.res.ok ? (five.res.data?.data?.attributes?.ohlcv_list ?? []).length : 0;
  if (!tfs.includes("1m") && fiveLen < 120) {
    thought("chartist", `young pool, only ${fiveLen} five minute candles, adding the 1 minute chart`);
    results.unshift(await fetchTf("1m"));
  }
  for (const { tf, res } of results) {
    if (!res.ok || !res.source) {
      gaps.push(`OHLCV ${tf}: ${res.error}`);
      continue;
    }
    const list: number[][] = res.data?.data?.attributes?.ohlcv_list ?? [];
    sourceByTf[tf] = res.source.id;
    thought("chartist", `reading ${list.length} ${tf} candles`);
    // the 1 minute chart of a brand new token gets an early read from as few as 20 candles
    const rd = readChart(toCandles(list), tf, Date.now() / 1000, tf === "1m" ? 20 : 60);
    if (rd && rd.bars < 60) thought("chartist", `early read of the ${tf} chart from ${rd.bars} candles, long window indicators not ready yet`);
    if (!rd) {
      gaps.push(`OHLCV ${tf}: only ${list.length} candles, not enough history to read`);
      continue;
    }
    readings.push(rd);
    const proven = rd.desk.active.filter((s) => s.n >= 8 && Math.abs(s.weight) > 0.05);
    thought("chartist", `${tf}: ${rd.desk.regime} market, tested 12 strategies on this chart, ${rd.desk.active.length ? `${rd.desk.active.length} firing (${proven.length} with a proven record)` : "none firing right now"}`);
    const sid = res.source.id;
    const m = `computed from ${rd.bars} ${tf} candles (${new Date(rd.firstT * 1000).toISOString().slice(0, 16)} → ${new Date(rd.lastT * 1000).toISOString().slice(0, 16)})`;
    evidence.push(fromSource(res.source, res.data, "data.attributes.ohlcv_list[0][4]", `close_${tf}`, `Last ${tf} close`, "price"));
    evidence.push(derived(`rsi_${tf}`, `RSI(14) ${tf}`, rd.indicators.rsi, "score", `Wilder RSI(14) ${m}`, sid));
    evidence.push(derived(`adx_${tf}`, `ADX(14) ${tf}`, rd.indicators.adx, "score", `Wilder ADX(14) ${m}`, sid));
    evidence.push(derived(`atr_pct_${tf}`, `ATR% ${tf}`, rd.indicators.atrPct, "pct", `ATR(14)/close ${m}`, sid));
    evidence.push(derived(`vol_z_${tf}`, `Volume z-score ${tf}`, rd.volume.z, "ratio", `(last vol − mean₅₀)/σ₅₀ ${m}`, sid));
    evidence.push(derived(`ta_score_${tf}`, `Chart score ${tf}`, rd.score, "score", `weighted trend/momentum/volume/structure/pattern composite ${m}`, sid));
    evidence.push(derived(`ema_stack_${tf}`, `EMA stack ${tf}`, rd.trend.emaStack, "text", `EMA 21/50/200 ordering vs close ${m}`, sid));
    evidence.push(derived(`structure_${tf}`, `Market structure ${tf}`, rd.structure.bias, "text", `fractal pivots (3/3) HH/HL/LH/LL labelling ${m}`, sid));
    if (rd.levels.supports[0]) evidence.push(derived(`support_${tf}`, `Nearest support ${tf}`, rd.levels.supports[0].price, "price", `pivot cluster (${rd.levels.supports[0].touches} touches) ${m}`, sid));
    if (rd.levels.resistances[0]) evidence.push(derived(`resistance_${tf}`, `Nearest resistance ${tf}`, rd.levels.resistances[0].price, "price", `pivot cluster (${rd.levels.resistances[0].touches} touches) ${m}`, sid));
    for (const p of rd.patterns.slice(0, 3)) evidence.push(derived(`pattern_${tf}_${p.name.replace(/\W+/g, "_")}`, `${p.name} (${tf})`, p.detail, "text", `geometric detector, quality ${p.confidence.toFixed(2)}`, sid));
    evidence.push(derived(`regime_${tf}`, `Market type ${tf}`, rd.desk.regime, "text", rd.desk.regimeWhy, sid));
    evidence.push(derived(`data_quality_${tf}`, `Chart data quality ${tf}`, Math.round(rd.quality.score * 100), "score", rd.quality.issues.length ? rd.quality.issues.join(", ") : "complete and recent candles", sid));
    evidence.push(derived(`read_conf_${tf}`, `Read confidence ${tf}`, Math.round(rd.confidence * 100), "score", "data quality, agreement between signals and proven setups", sid));
    for (const st of rd.desk.active.slice(0, 4)) {
      const rec = st.n ? `won ${st.wins} of ${st.n} past setups${st.expectancyR !== null ? `, ${st.expectancyR >= 0 ? "+" : ""}${st.expectancyR.toFixed(2)}R each` : ""}` : "no past setups on this chart";
      evidence.push(derived(`strat_${tf}_${st.id}`, `${st.name} (${tf})`, `${st.dir > 0 ? "long" : "short"} setup, ${rec}`, "text", `${st.idea}. Tested on this chart with a 1.5 ATR target and 1 ATR stop`, sid));
    }
    for (const e of rd.edges.filter((x) => x.n > 0)) evidence.push(derived(`edge_${tf}_${e.condition.replace(/\W+/g, "_")}`, `Self-backtest: ${e.condition} (${tf})`, e.hitRate === null ? null : +(e.hitRate * 100).toFixed(1), "pct", `hit rate over n=${e.n} prior occurrences, ${e.horizonBars}-bar forward return, same pool`, sid));
  }

  const conf = confluence(readings);
  const primary = readings.find((r) => r.tf === "1h") ?? readings.find((r) => r.tf === "15m") ?? readings[0] ?? null;
  const plan = primary ? tradePlan(primary) : null;
  if (readings.length) {
    const anySid = Object.values(sourceByTf)[0];
    evidence.push(derived("ta_confluence", "Multi timeframe confluence", conf.score, "score", `timeframe weighted chart scores (${readings.map((r) => r.tf).join(", ")}), weighted by data quality, agreement ${(conf.agreement * 100).toFixed(0)}%${conf.higherTimeframe ? `, ${conf.higherTimeframe.tf} trend ${conf.higherTimeframe.bias}` : ""}${conf.fightingHigherTimeframe.length ? `, ${conf.fightingHigherTimeframe.join(" and ")} discounted for fighting it` : ""}`, anySid));
  }
  const trend = primary ? primary.components.trend : null;
  const momentum = readings.length ? readings.reduce((s, r) => s + r.components.momentum, 0) / readings.length : null;
  const structure = primary ? (primary.components.structure + primary.components.patterns) / 2 : null;
  const summary = readings.length
    ? `${readings.length} timeframes read · overall ${conf.bias}, ${(conf.agreement * 100).toFixed(0)}% of timeframes agree · ${primary ? `${primary.desk.regime} on the ${primary.tf} chart, ${primary.desk.active.length} strategies firing` : ""}`
    : "no chart history available";
  return { summary, evidence, scores: { trend, momentum, structure }, flags: [], gaps, details: { readings, confluence: conf, plan, primaryTf: primary?.tf ?? null, sourceByTf } };
}
