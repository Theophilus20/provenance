import { CG } from "../coingecko/endpoints.ts";
import { dueEvaluations, saveEvaluation, creditFamily } from "../store/signals.ts";
import { readChart, toCandles } from "../ta/engine.ts";
import { audit, persistSources } from "../lineage.ts";
import { agentContext, bus } from "../bus.ts";
import { clamp } from "./types.ts";

/**
 * Self evaluation loop. For every signal horizon that has come due, fetch the
 * pool's actual OHLCV path between signal time and the horizon, score the
 * thesis, and credit/debit each signal family that took a side.
 */
export async function evaluateDue(): Promise<{ evaluated: number; results: any[] }> {
  const due = dueEvaluations();
  if (!due.length) return { evaluated: 0, results: [] };
  return agentContext.run({ agent: "auditor", runId: "audit" }, async () => {
    bus.emitEvent({ agent: "auditor", runId: "audit", type: "status", text: `scoring ${due.length} due signal horizon${due.length > 1 ? "s" : ""}`, data: { state: "working" } });
    const results: any[] = [];
    for (const e of due) {
      const h = e.horizon_hours as number;
      const [tf, agg, barSec] = h <= 4 ? (["minute", 5, 300] as const) : h <= 24 ? (["minute", 15, 900] as const) : (["hour", 1, 3600] as const);
      const dueSec = Math.floor(e.due_at / 1000);
      const startSec = Math.floor(e.created_at / 1000);
      const limit = Math.min(1000, Math.ceil((dueSec - startSec) / barSec) + 4);
      const res = await CG.poolOhlcv(e.pool, tf, agg, { before_timestamp: dueSec, limit });
      if (!res.ok || !res.source) {
        results.push({ id: e.id, error: res.error });
        continue;
      }
      const candles = toCandles(res.data?.data?.attributes?.ohlcv_list ?? []).filter((k) => k.t + barSec > startSec && k.t <= dueSec);
      if (!candles.length) {
        results.push({ id: e.id, error: "no candles in window" });
        continue;
      }
      const entry = e.entry_price as number;
      const exit = candles.at(-1)!.c;
      const r = ((exit - entry) / entry) * 100;
      const mfe = ((Math.max(...candles.map((k) => k.h)) - entry) / entry) * 100;
      const mae = ((Math.min(...candles.map((k) => k.l)) - entry) / entry) * 100;
      const exp = Math.max(0.5, Math.abs(e.expected_move_pct as number) * Math.sqrt(h / 24));
      let outcome: string, score: number;
      if (e.direction === "long") {
        outcome = r >= exp * 0.25 ? "hit" : r > 0 ? "partial" : "miss";
        score = clamp(r / exp);
      } else if (e.direction === "avoid") {
        outcome = r <= -exp * 0.25 ? "hit" : r < 0 ? "partial" : "miss";
        score = clamp(-r / exp);
      } else {
        outcome = Math.abs(r) <= exp ? "hit" : "miss";
        score = clamp(1 - Math.abs(r) / exp);
      }
      persistSources([res.source.id]);
      saveEvaluation(e.id, { exitPrice: exit, returnPct: r, mfePct: mfe, maePct: mae, outcome, score, sourceId: res.source.id });
      // credit families on the primary horizon only (avoid quadruple counting)
      if (h === 24 && Math.abs(r) > 0.5) {
        const fam = JSON.parse(e.families) as Record<string, number | null>;
        for (const [f, s] of Object.entries(fam)) if (s !== null && Math.abs(s) > 0.15) creditFamily(f, e.regime, Math.sign(s) === Math.sign(r));
      }
      audit("evaluation", e.signal_id, { horizon: h, entry, exit, returnPct: r, outcome, source: res.source.id });
      const out = { id: e.id, signalId: e.signal_id, symbol: e.symbol, horizon: h, returnPct: +r.toFixed(2), outcome };
      results.push(out);
      bus.emitEvent({ agent: "auditor", runId: "audit", type: "verdict", text: `${e.symbol} after ${h >= 168 ? "7 days" : h + "h"}: ${r >= 0 ? "+" : ""}${r.toFixed(2)}%, call was ${outcome === "hit" ? "right" : outcome === "partial" ? "partly right" : "wrong"}`, data: out });
    }
    bus.emitEvent({ agent: "auditor", runId: "audit", type: "handoff", text: (() => { const n = results.filter((x) => !x.error).length; return n ? `checked ${n} past call${n === 1 ? "" : "s"} against what happened` : "no past calls due for checking yet"; })(), data: { state: "done" } });
    return { evaluated: results.filter((x) => !x.error).length, results };
  });
}

/**
 * Point in time chart-only replay on hourly candles. At each step the chart reader
 * only sees candles up to that bar, so there is no look-ahead. Labelled BACKTEST -
 * it measures the chart family only, not the full multi source agent.
 */
export async function backtest(pool: string, runId = "backtest") {
  return agentContext.run({ agent: "auditor", runId }, async () => {
    bus.emitEvent({ agent: "auditor", runId, type: "status", text: "point in time replay on 1h candles", data: { state: "working" } });
    const res = await CG.poolOhlcv(pool, "hour", 1, { limit: 1000 });
    if (!res.ok || !res.source) return { ok: false, error: res.error };
    const c = toCandles(res.data?.data?.attributes?.ohlcv_list ?? []);
    if (c.length < 260) return { ok: false, error: `This token needs about 11 days of hourly history for a fair replay, it has ${c.length} hours so far.` };
    const trades: { t: number; dir: "long" | "avoid"; score: number; r4: number; r24: number }[] = [];
    for (let i = 220; i < c.length - 25; i += 3) {
      const rd = readChart(c.slice(0, i + 1), "1h");
      if (!rd || Math.abs(rd.score) < 0.2) continue;
      const p = c[i].c;
      trades.push({ t: c[i].t, dir: rd.score > 0 ? "long" : "avoid", score: rd.score, r4: ((c[i + 4].c - p) / p) * 100, r24: ((c[i + 24].c - p) / p) * 100 });
    }
    const stat = (xs: typeof trades, key: "r4" | "r24") => {
      const signed = xs.map((x) => (x.dir === "long" ? x[key] : -x[key]));
      return { n: xs.length, hitRate: xs.length ? signed.filter((v) => v > 0).length / xs.length : null, avgSignedPct: xs.length ? signed.reduce((a, b) => a + b, 0) / xs.length : null };
    };
    let eq = 0;
    const equity = trades.map((x) => ({ t: x.t, eq: +(eq += x.dir === "long" ? x.r24 : -x.r24).toFixed(3) }));
    const buyHold = ((c.at(-1)!.c - c[220].c) / c[220].c) * 100;
    const out = {
      ok: true,
      label: "BACKTEST · point in time, chart family only, 1h bars, no fees/slippage",
      sourceId: res.source.id,
      bars: c.length,
      from: c[220].t,
      to: c.at(-1)!.t,
      h4: stat(trades, "r4"),
      h24: stat(trades, "r24"),
      longs: stat(trades.filter((x) => x.dir === "long"), "r24"),
      avoids: stat(trades.filter((x) => x.dir === "avoid"), "r24"),
      buyHoldPct: +buyHold.toFixed(2),
      equity,
      trades: trades.slice(-60),
    };
    bus.emitEvent({ agent: "auditor", runId, type: "handoff", text: `replayed ${trades.length} chart signals · 24h hit ${out.h24.hitRate !== null ? (out.h24.hitRate * 100).toFixed(0) + "%" : "n/a"}`, data: { state: "done" } });
    return out;
  });
}
