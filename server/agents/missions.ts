import { randomBytes } from "node:crypto";
import { z } from "zod";
import { bus, type AgentEvent } from "../bus.ts";
import { audit } from "../lineage.ts";
import { analyze } from "./orchestrator.ts";
import { agenticScan } from "./scoutRun.ts";
import { evaluateDue } from "./auditor.ts";
import { performance as perf } from "../store/signals.ts";
import { treasuryCheck } from "../treasury.ts";
import { runLaunchRadar } from "./launchRadar.ts";
import { isValidPubkey } from "../solana/rpc.ts";
import { jsonComplete, llmState } from "../reasoning/openrouter.ts";
import { riskCtx, type Risk } from "../config.ts";
import { kvGet, kvSet } from "../store/db.ts";

/**
 * Missions: the user describes a task in plain language, the team plans it
 * (LLM planner when configured, deterministic rules otherwise), carries it out
 * with the same agents and files a report. Not a chat: a unit of work.
 */

export type MissionType = "research" | "patrol" | "audit" | "treasury" | "launches";
export interface Mission {
  id: string;
  text: string;
  createdAt: number;
  finishedAt: number | null;
  status: "planning" | "running" | "done" | "failed";
  plan: { type: MissionType; targets: string[]; rules: { minLiquidityUsd?: number; minVolume24hUsd?: number; maxAgeHours?: number }; summary: string; planner: "llm" | "rules" } | null;
  steps: { at: number; agent: string; text: string }[];
  result: any;
  report: string | null;
  error: string | null;
  /** found: a usable result; weak: results but nothing worth acting on; empty: nothing matched */
  outcome?: "found" | "weak" | "empty";
  /** anonymous browser id of whoever asked; missions are private to it */
  owner?: string;
}

const missions: Mission[] = [];
/** mission id -> owner, kept longer than the mission list so old events stay private */
const owners = new Map<string, string>();
const strip = ({ owner: _o, ...m }: Mission) => m;
/** Each browser sees only the missions it asked for. */
export const listMissions = (owner: string) => missions.filter((m) => m.owner === owner).slice(0, 40).map(strip);
/** Who owns the mission behind an event run id (mission run ids start with the mission id). */
export function missionOwner(runId?: string): string | undefined {
  if (!runId || !runId.startsWith("msn_")) return undefined;
  const cut = runId.indexOf("_", 4);
  return owners.get(cut > 0 ? runId.slice(0, cut) : runId);
}

const STOP = new Set("the a an and or for to of on in is it this that with about me my please can you check research analyse analyze look into how what whats safe buy sell token coin price now right today find scan new pools pool solana sol over under than liquidity volume hours hour h compare vs versus deep dive report on at".split(" "));

function num(s: string) {
  const m = s.match(/(\d+(?:\.\d+)?)\s*([kKmM])?/);
  if (!m) return undefined;
  return Number(m[1]) * (m[2]?.toLowerCase() === "m" ? 1e6 : m[2]?.toLowerCase() === "k" ? 1e3 : 1);
}

export function rulePlan(text: string): Mission["plan"] {
  const t = text.trim();
  const lower = t.toLowerCase();
  const addresses = t.match(/[1-9A-HJ-NP-Za-km-z]{32,44}/g)?.filter(isValidPubkey) ?? [];
  if (/treasury|wallet|vault|portfolio|multisig|holdings/.test(lower) && addresses.length) return { type: "treasury", targets: [addresses[0]], rules: {}, summary: `Check treasury ${addresses[0].slice(0, 4)}…${addresses[0].slice(-4)} for exposure and runway`, planner: "rules" };
  if (/new (coins?|tokens?|launch|listings?)|launch(es|ed)?|fresh|just launched|newly/.test(lower)) {
    const age = lower.match(/(?:under|less than|last|past|within)s*(d+)s*(?:h|hours?)/)?.[1];
    return { type: "launches", targets: [], rules: { maxAgeHours: age ? Number(age) : undefined }, summary: `Find new Solana launches${age ? ` from the last ${age}h` : ""} and research each in depth`, planner: "rules" };
  }
  if (/score|evaluate|track record|past (calls|signals)|outcomes|how (accurate|good)/.test(lower)) return { type: "audit", targets: [], rules: {}, summary: "Score every due signal against what the market actually did", planner: "rules" };
  if (/\b(find|scan|patrol|discover|hunt|gems?|opportunit|new pools?|trending|best)\b/.test(lower) && !/\$[a-z]/i.test(t)) {
    const liq = lower.match(/(\$?\d+(?:\.\d+)?\s*[km]?)\s*(?:\+\s*)?(?:of\s+)?liquidity/)?.[1] ?? lower.match(/liquidity\s*(?:over|above|>|of at least)?\s*(\$?\d+(?:\.\d+)?\s*[km]?)/)?.[1];
    const age = lower.match(/(?:under|less than|younger than|<)\s*(\d+)\s*(?:h|hours?)/)?.[1];
    const vol = lower.match(/(\$?\d+(?:\.\d+)?\s*[km]?)\s*(?:of\s+)?volume/)?.[1];
    const rules = { minLiquidityUsd: liq ? num(liq) : undefined, maxAgeHours: age ? Number(age) : undefined, minVolume24hUsd: vol ? num(vol) : undefined };
    return { type: "patrol", targets: [], rules, summary: `Patrol Solana pools${rules.minLiquidityUsd ? ` with at least $${rules.minLiquidityUsd.toLocaleString()} liquidity` : ""}${rules.maxAgeHours ? ` younger than ${rules.maxAgeHours}h` : ""}, screen the best and research the winner`, planner: "rules" };
  }
  const dollar = [...t.matchAll(/\$([A-Za-z][A-Za-z0-9]{1,11})/g)].map((m) => m[1]);
  const caps = t.split(/[\s,]+/).filter((w) => /^[A-Z][A-Z0-9]{1,9}$/.test(w) && !STOP.has(w.toLowerCase()));
  const words = t.split(/[\s,?.!]+/).filter((w) => /^[A-Za-z][A-Za-z0-9]{1,14}$/.test(w) && !STOP.has(w.toLowerCase()));
  const targets = [...new Set([...addresses, ...dollar, ...caps, ...(dollar.length || caps.length || addresses.length ? [] : words.slice(-1))])].slice(0, 3);
  if (!targets.length) return null;
  return { type: "research", targets, rules: {}, summary: targets.length > 1 ? `Research and compare ${targets.join(", ")}` : `Full research on ${targets[0]}`, planner: "rules" };
}

const PlanSchema = z.object({
  type: z.enum(["research", "patrol", "audit", "treasury", "launches"]),
  targets: z.array(z.string()),
  min_liquidity_usd: z.number().nullable(),
  max_age_hours: z.number().nullable(),
  summary: z.string(),
});

async function llmPlan(text: string): Promise<Mission["plan"]> {
  const { data } = await jsonComplete(
    `You plan missions for Provenance, a team of research agents for Solana tokens. Pick one mission type:
- research: deep research on 1 to 3 named tokens (targets = symbols, names or mint addresses exactly as the user wrote them)
- patrol: find and screen new or trending Solana pools by rules, then research the best one
- audit: score Provenance's past signals against real outcomes
- treasury: inspect a wallet or Squads vault (targets = the address)
- launches: find newly launched tokens and research each one in depth
Write the summary as one short imperative sentence without dashes.`,
    text,
    PlanSchema,
    "mission_plan",
    "low",
  );
  return { type: data.type, targets: data.targets.slice(0, 3), rules: { minLiquidityUsd: data.min_liquidity_usd ?? undefined, maxAgeHours: data.max_age_hours ?? undefined }, summary: data.summary.replace(/[—–]/g, ","), planner: "llm" };
}

function emit(m: Mission, text: string, state: string) {
  bus.emitEvent({ agent: "system", runId: m.id, type: "status", text, data: { kind: "mission", missionId: m.id, state } });
}

export async function createMission(text: string, owner: string, preset: Mission["plan"] = null) {
  const m: Mission = { id: "msn_" + Date.now().toString(36) + randomBytes(2).toString("hex"), text, createdAt: Date.now(), finishedAt: null, status: "planning", plan: preset, steps: [], result: null, report: null, error: null, owner };
  owners.set(m.id, owner);
  if (owners.size > 20000) owners.delete(owners.keys().next().value!);
  missions.unshift(m);
  // each browser keeps its latest 50 missions; finished ones beyond that are dropped, oldest first
  const mine = missions.filter((x) => x.owner === owner && x.status !== "planning" && x.status !== "running");
  for (const old of mine.slice(49)) missions.splice(missions.indexOf(old), 1);
  if (missions.length > 3000) missions.pop();
  emit(m, `mission received: ${text}`, "planning");
  void run(m);
  return strip(m);
}

async function run(m: Mission) {
  const listener = (e: AgentEvent) => {
    if (!e.runId || !e.runId.startsWith(m.id) || e.type === "call" || e.type === "tick") return;
    if (e.agent === "system" && (e.data as any)?.kind === "mission") return;
    m.steps.push({ at: e.ts, agent: e.agent, text: e.text.replace(/[—–]/g, ",") });
    if (m.steps.length > 80) m.steps.shift();
  };
  bus.on("event", listener);
  try {
    let plan: Mission["plan"] = m.plan;
    if (!plan && llmState.enabled) {
      try {
        plan = await llmPlan(m.text);
      } catch {
        plan = null;
      }
    }
    if (!m.plan) plan = plan && (plan.type !== "research" || plan.targets.length) ? plan : rulePlan(m.text);
    if (!plan) throw new Error("I could not tell which token or task you mean. Try “Research BONK” or “Patrol new pools over $100k liquidity”.");
    m.plan = plan;
    m.status = "running";
    emit(m, `plan: ${plan.summary}`, "running");
    bus.emitEvent({ agent: "arbiter", runId: m.id, type: "thought", text: `mission plan: ${plan.summary}` });

    if (plan.type === "research") {
      const out: any[] = [];
      for (let i = 0; i < plan.targets.length; i++) {
        const r: any = await analyze(plan.targets[i], { runId: `${m.id}_r${i}`, origin: "user" });
        if (r?.ok) {
          const s = r.signal;
          out.push({ ok: true, signalId: s.signalId, symbol: s.target.symbol, mint: s.target.mint, image: s.target.image, verdict: s.fusion.verdict, direction: s.fusion.direction, composite: s.fusion.composite, confidence: s.fusion.confidence, headline: s.memo.headline, flags: s.flags.filter((f: any) => f.severity === "block").map((f: any) => String(f.message).replace(/s*(.*)$/, "").toLowerCase()) });
        } else out.push({ ok: false, target: plan.targets[i], error: r?.error ?? "failed" });
      }
      m.result = { kind: "research", items: out };
      const okItems = out.filter((x) => x.ok);
      const best = [...okItems].sort((a, b) => b.composite * b.confidence - a.composite * a.confidence)[0];
      m.report = okItems.length
        ? okItems.map((x) => `${x.symbol}: ${x.verdict.toLowerCase()} (score ${x.composite >= 0 ? "+" : ""}${x.composite.toFixed(2)}, confidence ${Math.round(x.confidence * 100)}%)${x.flags.length ? `, blocked because ${x.flags.slice(0, 2).join(" and ")}` : ""}.`).join(" ") + (okItems.length > 1 && best ? ` Strongest setup: ${best.symbol}.` : "")
        : "No target could be resolved to a Solana pool.";
      m.outcome = !okItems.length ? "empty" : okItems.some((x) => x.verdict === "ACTIONABLE") ? "found" : "weak";
    } else if (plan.type === "patrol") {
      const r = await agenticScan({ runId: m.id, rules: Object.fromEntries(Object.entries(plan.rules).filter(([, v]) => v !== undefined)) as any, deepDive: true, analyze: (mint) => analyze(mint, { runId: `${m.id}_deep`, origin: "user" }) });
      m.result = { kind: "patrol", scanned: r.scanned, screened: r.screened, deepDive: r.deepDive, summary: r.summary, gaps: r.gaps };
      m.report = r.summary.replace(/\.?$/, ".");
      m.outcome = !r.screened.length ? "empty" : r.deepDive ? "found" : "weak";
    } else if (plan.type === "launches") {
      const r = await runLaunchRadar({ runId: m.id, maxAgeHours: plan.rules.maxAgeHours, minLiquidityUsd: plan.rules.minLiquidityUsd });
      m.result = { kind: "launches", launches: r.launches.map((l) => ({ ...l, evidence: undefined })), feeds: r.feeds, summary: r.summary, relaxed: r.relaxed ?? null };
      m.report = r.summary.replace(/\.?$/, ".");
      m.outcome = !r.launches.length ? "empty" : r.launches.some((l) => l.decision === "research") ? "found" : "weak";
    } else if (plan.type === "audit") {
      const ev = await evaluateDue();
      const p = perf();
      m.result = { kind: "audit", evaluated: ev.results, performance: p };
      const h24 = (p.byHorizon as any)["24h"];
      m.report = `Scored ${ev.evaluated} due horizon${ev.evaluated === 1 ? "" : "s"}. ${h24 ? `24h hit rate ${Math.round((h24.hits / h24.n) * 100)}% over ${h24.n} signals.` : "No 24h outcomes yet."} ${p.pending} horizons still pending.`;
    } else {
      const addr = plan.targets[0];
      if (!addr || !isValidPubkey(addr)) throw new Error("A treasury mission needs a valid Solana address.");
      bus.emitEvent({ agent: "executor", runId: m.id, type: "status", text: `inspecting treasury ${addr.slice(0, 4)}…${addr.slice(-4)}`, data: { state: "working" } });
      const t = await treasuryCheck(addr, {});
      bus.emitEvent({ agent: "executor", runId: m.id, type: "handoff", text: `treasury worth $${Math.round(t.totalUsd).toLocaleString()}, ${t.breaches.length} breach${t.breaches.length === 1 ? "" : "es"}`, data: { state: "done", evidence: t.holdings.length } });
      m.result = { kind: "treasury", ...t };
      m.report = `Treasury holds $${Math.round(t.totalUsd).toLocaleString()} across ${t.holdings.length} assets, ${t.stablePct !== null ? Math.round(t.stablePct) : 0}% in stablecoins. ${t.breaches.length ? `Breaches: ${t.breaches.join("; ")}.` : "No policy breaches."}`;
    }
    m.status = "done";
    emit(m, `mission complete: ${m.report}`, "done");
  } catch (e: any) {
    m.status = "failed";
    m.error = e?.message ?? String(e);
    emit(m, `mission failed: ${m.error}`, "failed");
  } finally {
    m.finishedAt = Date.now();
    bus.off("event", listener);
    audit("mission", m.id, { text: m.text, plan: m.plan, status: m.status, report: m.report });
  }
}

// ── PERSONAL PATROLS ──────────────────────────────────────────────────────
// Every visitor can run their own autonomous patrol. Each round is filed as a patrol mission in that
// visitor's private Missions list and uses their own risk limits. A patrol stops by itself when its
// browser has not been seen for two hours, so nobody's patrol runs forever.

export interface PatrolRules { minLiquidityUsd?: number; minVolume24hUsd?: number; maxAgeHours?: number }
interface Patrol { on: boolean; rules: PatrolRules; intervalSec: number; nextScan: number; lastRun: number; lastSeen: number; risk: Risk | null; current: string | null; timer: ReturnType<typeof setTimeout> | null }

const patrols = new Map<string, Patrol>();
const MAX_ACTIVE = 25;
const IDLE_MS = 2 * 3600_000;
const INTERVALS = [300, 900, 1800, 3600];
const DEFAULT_RULES: PatrolRules = { minLiquidityUsd: 50_000 };

function savePatrols() {
  const out: Record<string, Omit<Patrol, "timer" | "current">> = {};
  for (const [k, p] of patrols) if (p.on) out[k] = { on: p.on, rules: p.rules, intervalSec: p.intervalSec, nextScan: p.nextScan, lastRun: p.lastRun, lastSeen: p.lastSeen, risk: p.risk };
  kvSet("patrols", out);
}

/** A browser made a request: its patrol keeps running and follows the limits that browser has saved now. */
export function touchPatrol(owner: string, risk?: Risk) {
  const p = patrols.get(owner);
  if (!p) return;
  p.lastSeen = Date.now();
  if (risk && JSON.stringify(risk) !== JSON.stringify(p.risk)) {
    p.risk = { ...risk };
    savePatrols();
  }
}

export function patrolState(owner: string) {
  const p = patrols.get(owner);
  if (!p) return { on: false, rules: DEFAULT_RULES, intervalSec: 900, nextScan: 0, lastRun: 0, intervals: INTERVALS };
  return { on: p.on, rules: p.rules, intervalSec: p.intervalSec, nextScan: p.on ? p.nextScan : 0, lastRun: p.lastRun, intervals: INTERVALS };
}

function schedule(owner: string, p: Patrol, delayMs: number) {
  if (p.timer) clearTimeout(p.timer);
  p.nextScan = Date.now() + delayMs;
  // run outside any request so the visitor's saved limits, not a stranger's, apply
  p.timer = riskCtx.exit(() => setTimeout(() => void round(owner), delayMs));
}

async function round(owner: string) {
  const p = patrols.get(owner);
  if (!p || !p.on) return;
  if (Date.now() - p.lastSeen > IDLE_MS) {
    stop(owner, p);
    return;
  }
  // the previous round is still working: check again shortly instead of piling up
  const prev = p.current ? missions.find((m) => m.id === p.current) : null;
  if (prev && (prev.status === "planning" || prev.status === "running")) return schedule(owner, p, 60_000);
  const r = p.rules;
  const summary = `Patrol Solana pools${r.minLiquidityUsd ? ` with at least $${r.minLiquidityUsd.toLocaleString()} liquidity` : ""}${r.maxAgeHours ? ` younger than ${r.maxAgeHours}h` : ""}, screen the best and research the winner`;
  const plan: Mission["plan"] = { type: "patrol", targets: [], rules: { ...r }, summary, planner: "rules" };
  const run = () => createMission("Autonomous patrol round", owner, plan);
  const m = p.risk ? await riskCtx.run(p.risk, run) : await run();
  p.current = m.id;
  p.lastRun = Date.now();
  schedule(owner, p, p.intervalSec * 1000);
  savePatrols();
}

function stop(owner: string, p: Patrol) {
  p.on = false;
  if (p.timer) clearTimeout(p.timer);
  p.timer = null;
  p.nextScan = 0;
  savePatrols();
}

/** Turn a visitor's own patrol on or off, or change its rules and schedule. */
export function setPatrol(owner: string, input: { on?: boolean; rules?: any; intervalSec?: number }, risk: Risk) {
  const p: Patrol = patrols.get(owner) ?? { on: false, rules: { ...DEFAULT_RULES }, intervalSec: 900, nextScan: 0, lastRun: 0, lastSeen: Date.now(), risk: null, current: null, timer: null };
  patrols.set(owner, p);
  p.lastSeen = Date.now();
  p.risk = { ...risk };
  if (input.rules && typeof input.rules === "object") {
    const clean: PatrolRules = {};
    const lim: Record<keyof PatrolRules, [number, number]> = { minLiquidityUsd: [0, 1e9], minVolume24hUsd: [0, 1e10], maxAgeHours: [1, 720] };
    for (const k of Object.keys(lim) as (keyof PatrolRules)[]) {
      const v = input.rules[k];
      if (v === undefined || v === null || v === "") continue;
      const n = Number(v);
      if (Number.isFinite(n)) clean[k] = Math.min(lim[k][1], Math.max(lim[k][0], n));
    }
    p.rules = clean;
  }
  if (input.intervalSec !== undefined) {
    const n = Number(input.intervalSec);
    p.intervalSec = INTERVALS.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a), 900);
  }
  if (input.on === true && !p.on) {
    const active = [...patrols.values()].filter((x) => x.on).length;
    if (active >= MAX_ACTIVE) return { error: "Too many patrols are running on this server right now. Try again in a little while." };
    p.on = true;
    schedule(owner, p, 1_000);
  } else if (input.on === false && p.on) stop(owner, p);
  else if (p.on && input.intervalSec !== undefined) schedule(owner, p, Math.min(p.intervalSec * 1000, Math.max(5_000, p.nextScan - Date.now())));
  savePatrols();
  return patrolState(owner);
}

/** After a restart, resume the patrols that were on. */
export function restorePatrols() {
  const saved = kvGet<Record<string, any>>("patrols", {});
  for (const [owner, v] of Object.entries(saved)) {
    if (!v?.on || Date.now() - (v.lastSeen ?? 0) > IDLE_MS) continue;
    const p: Patrol = { on: true, rules: v.rules ?? { ...DEFAULT_RULES }, intervalSec: INTERVALS.includes(v.intervalSec) ? v.intervalSec : 900, nextScan: 0, lastRun: v.lastRun ?? 0, lastSeen: v.lastSeen, risk: v.risk ?? null, current: null, timer: null };
    patrols.set(owner, p);
    schedule(owner, p, Math.max(10_000, (v.nextScan ?? 0) - Date.now()));
  }
}
