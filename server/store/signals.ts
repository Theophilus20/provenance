import { db } from "./db.ts";
import type { Family } from "../agents/types.ts";

export const FAMILIES: Family[] = ["trend", "momentum", "structure", "flow", "liquidity", "holders", "security", "narrative", "relative"];
export const BASE_WEIGHT: Record<Family, number> = { trend: 0.16, momentum: 0.12, structure: 0.12, flow: 0.16, liquidity: 0.08, holders: 0.08, security: 0.1, narrative: 0.08, relative: 0.1 };
export const HORIZONS_H = [1, 4, 24, 168];

/** Beta(hits+1, misses+1) posterior per family × regime. Multiplier maps posterior mean 0..1 → 0.5..1.5. */
export function learnedWeights(regime: string) {
  const rows = db.prepare("SELECT family, regime, hits, misses FROM weights WHERE regime IN (?, 'all')").all(regime) as any[];
  const out: Record<string, { weight: number; mean: number; n: number; base: number }> = {};
  for (const f of FAMILIES) {
    const r = rows.find((x) => x.family === f && x.regime === regime) ?? rows.find((x) => x.family === f && x.regime === "all");
    const hits = r?.hits ?? 0, misses = r?.misses ?? 0;
    const mean = (hits + 1) / (hits + misses + 2);
    out[f] = { weight: BASE_WEIGHT[f] * (0.5 + mean), mean, n: hits + misses, base: BASE_WEIGHT[f] };
  }
  return out;
}

export function creditFamily(family: string, regime: string, hit: boolean) {
  for (const reg of [regime, "all"]) {
    db.prepare(
      `INSERT INTO weights (family, regime, hits, misses, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(family, regime) DO UPDATE SET hits = hits + excluded.hits, misses = misses + excluded.misses, updated_at = excluded.updated_at`,
    ).run(family, reg, hit ? 1 : 0, hit ? 0 : 1, Date.now());
  }
}

export interface StoredSignal {
  id: string;
  createdAt: number;
  mint: string;
  pool: string | null;
  symbol: string;
  name: string;
  direction: "long" | "avoid" | "watch";
  score: number;
  confidence: number;
  regime: string;
  entryPrice: number | null;
  entrySource: string | null;
  expectedMovePct: number;
  horizonHours: number;
  verdict: string;
  families: Record<string, number | null>;
  payload: any;
  /** anonymous id of the browser that asked for this research */
  owner?: string | null;
}

export function saveSignal(s: StoredSignal) {
  db.prepare(
    `INSERT OR REPLACE INTO signals (id, created_at, mint, pool, symbol, name, direction, score, confidence, regime, entry_price, entry_source, expected_move_pct, horizon_hours, verdict, families, payload, owner)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(s.id, s.createdAt, s.mint, s.pool, s.symbol, s.name, s.direction, s.score, s.confidence, s.regime, s.entryPrice, s.entrySource, s.expectedMovePct, s.horizonHours, s.verdict, JSON.stringify(s.families), JSON.stringify(s.payload), s.owner ?? null);
  if (s.entryPrice !== null && s.pool) {
    const ins = db.prepare("INSERT OR IGNORE INTO evaluations (id, signal_id, horizon_hours, due_at, kind) VALUES (?, ?, ?, ?, 'live')");
    for (const h of HORIZONS_H) ins.run(`${s.id}_${h}h`, s.id, h, s.createdAt + h * 3.6e6);
  }
}

const rowToSignal = (r: any): StoredSignal => ({
  id: r.id, createdAt: r.created_at, mint: r.mint, pool: r.pool, symbol: r.symbol, name: r.name, direction: r.direction, score: r.score, confidence: r.confidence,
  regime: r.regime, entryPrice: r.entry_price, entrySource: r.entry_source, expectedMovePct: r.expected_move_pct, horizonHours: r.horizon_hours, verdict: r.verdict,
  families: JSON.parse(r.families), payload: JSON.parse(r.payload),
});

export function getSignal(id: string) {
  const r = db.prepare("SELECT * FROM signals WHERE id = ?").get(id);
  return r ? rowToSignal(r) : null;
}

/** The verdicts one browser asked for, newest first. */
export function listSignals(limit = 50, owner: string | null = null) {
  if (!owner) return [];
  const rows = db.prepare("SELECT id, created_at, mint, pool, symbol, name, direction, score, confidence, regime, entry_price, verdict, families, expected_move_pct, horizon_hours FROM signals WHERE owner = ? ORDER BY created_at DESC LIMIT ?").all(owner, limit) as any[];
  const evStmt = db.prepare("SELECT * FROM evaluations WHERE signal_id = ? ORDER BY horizon_hours");
  const evs = (id: string) => evStmt.all(id);
  return rows.map((r) => ({
    id: r.id, createdAt: r.created_at, mint: r.mint, pool: r.pool, symbol: r.symbol, name: r.name, direction: r.direction, score: r.score, confidence: r.confidence,
    regime: r.regime, entryPrice: r.entry_price, verdict: r.verdict, families: JSON.parse(r.families), expectedMovePct: r.expected_move_pct, horizonHours: r.horizon_hours,
    evaluations: (evs(r.id) as any[]).map((e) => ({ horizonHours: e.horizon_hours, dueAt: e.due_at, evaluatedAt: e.evaluated_at, returnPct: e.return_pct, mfePct: e.mfe_pct, maePct: e.mae_pct, outcome: e.outcome, score: e.score, sourceId: e.source_id })),
  }));
}

export function dueEvaluations(now = Date.now()) {
  return db.prepare("SELECT e.*, s.pool, s.entry_price, s.direction, s.expected_move_pct, s.families, s.regime, s.created_at, s.symbol, s.confidence FROM evaluations e JOIN signals s ON s.id = e.signal_id WHERE e.evaluated_at IS NULL AND e.due_at <= ? AND e.kind = 'live' ORDER BY e.due_at LIMIT 25").all(now) as any[];
}

export function saveEvaluation(id: string, v: { exitPrice: number; returnPct: number; mfePct: number; maePct: number; outcome: string; score: number; sourceId: string }) {
  db.prepare("UPDATE evaluations SET evaluated_at = ?, exit_price = ?, return_pct = ?, mfe_pct = ?, mae_pct = ?, outcome = ?, score = ?, source_id = ? WHERE id = ?").run(Date.now(), v.exitPrice, v.returnPct, v.mfePct, v.maePct, v.outcome, v.score, v.sourceId, id);
}

/** Track record of one browser's own verdicts. The learned agent weights stay shared: they hold no one's data. */
export function performance(owner: string | null = null) {
  const who = owner ?? "";
  const rows = db.prepare("SELECT e.horizon_hours h, e.outcome, e.return_pct r, e.score sc, s.direction d, s.confidence c FROM evaluations e JOIN signals s ON s.id = e.signal_id WHERE e.evaluated_at IS NOT NULL AND e.kind='live' AND s.owner = ?").all(who) as any[];
  const byH: Record<string, { n: number; hits: number; partial: number; misses: number; avgRet: number; brier: number }> = {};
  for (const r of rows) {
    const k = `${r.h}h`;
    const b = (byH[k] ??= { n: 0, hits: 0, partial: 0, misses: 0, avgRet: 0, brier: 0 });
    b.n++;
    if (r.outcome === "hit") b.hits++;
    else if (r.outcome === "partial") b.partial++;
    else b.misses++;
    b.avgRet += (r.d === "avoid" ? -r.r : r.r) / 1;
    b.brier += (r.c - (r.outcome === "hit" ? 1 : 0)) ** 2;
  }
  for (const b of Object.values(byH)) {
    b.avgRet = b.n ? b.avgRet / b.n : 0;
    b.brier = b.n ? b.brier / b.n : 0;
  }
  // calibration buckets
  const buckets = [0, 0.2, 0.4, 0.6, 0.8, 1.01].slice(0, -1).map((lo, i, arr) => {
    const hi = [0.2, 0.4, 0.6, 0.8, 1.01][i];
    const inB = rows.filter((r) => r.c >= lo && r.c < hi && r.h === 24);
    return { lo, hi: Math.min(hi, 1), n: inB.length, hitRate: inB.length ? inB.filter((r) => r.outcome === "hit").length / inB.length : null };
  });
  const weights = db.prepare("SELECT family, regime, hits, misses FROM weights ORDER BY family, regime").all();
  const totals = db.prepare("SELECT COUNT(*) n, SUM(CASE WHEN verdict='REJECTED' THEN 1 ELSE 0 END) rejected, SUM(CASE WHEN verdict='ACTIONABLE' THEN 1 ELSE 0 END) actionable FROM signals WHERE owner = ?").get(who);
  const pending = (db.prepare("SELECT COUNT(*) n FROM evaluations e JOIN signals s ON s.id = e.signal_id WHERE e.evaluated_at IS NULL AND e.kind='live' AND s.owner = ?").get(who) as any).n;
  return { byHorizon: byH, calibration: buckets, weights, totals, pending };
}
