import { z } from "zod";
import { jsonComplete, llmState } from "./openrouter.ts";
import { getSource, type Evidence } from "../lineage.ts";
import { verifyClaims, type VerifiedClaim } from "./grounding.ts";
import type { RiskFlag } from "../agents/types.ts";
import { bus } from "../bus.ts";

const MemoSchema = z.object({
  headline: z.string(),
  stance: z.enum(["long", "avoid", "watch"]),
  thesis: z.string(),
  claims: z.array(z.object({ text: z.string(), evidence_ids: z.array(z.string()), kind: z.enum(["bull", "bear", "risk", "context"]) })),
  catalysts: z.array(z.string()),
  invalidation: z.string(),
  what_would_change_my_mind: z.string(),
  scenarios: z.object({ bull: z.string(), base: z.string(), bear: z.string() }),
  watch: z.array(z.string()),
});
export type MemoDraft = z.infer<typeof MemoSchema>;

export interface Memo {
  headline: string;
  stance: "long" | "avoid" | "watch";
  thesis: string;
  claims: (VerifiedClaim & { kind: string })[];
  catalysts: string[];
  invalidation: string;
  changeMind: string;
  scenarios?: { bull: string; base: string; bear: string };
  watch?: string[];
  grounding: number;
  author: "llm" | "deterministic";
  model?: string;
}

const SYSTEM = `You are the Arbiter inside Provenance, a grounded research agent for long tail Solana tokens.
You receive an evidence package: every line is [evidence_id] label = value (source). Values come from CoinGecko / GeckoTerminal REST, Solana RPC, Jupiter quotes, or deterministic computations over them.

Rules, these are enforced by an automatic verifier after you answer:
1. Every claim must cite the evidence_ids it rests on. A claim without citations is discarded.
2. Never write a number that is not present in the cited evidence (rounding is fine). Do not compute new figures, forecasts, or price targets that are not in the evidence. Words like "roughly double" are fine; invented digits are not.
3. If data is missing (listed under GAPS), say it is missing, never fill it in.
4. Blocking risk flags override everything: if any flag has severity "block", stance must be "avoid".
5. Write like a senior analyst protecting a client's real money: specific, exact, no filler. 10 to 16 claims.
6. Cover every area the evidence supports, at least one claim each: contract safety (mint, freeze, extensions), who holds the supply (largest wallet, top 10, clusters), liquidity and the sell test (can a buyer get out, at what cost), trading activity (sellers vs buyers, volume vs liquidity, net flow), the chart and the strategies firing, and market context.
7. Say plainly what the SAFETY GATE lines mean for a buyer. Never present a token as buyable if any gate line is not proven or any flag blocks.
8. scenarios: bull, base and bear, one or two sentences each, describing what would have to happen, with no new numbers.
9. watch: 3 to 5 concrete things to monitor next (for example a wallet selling, liquidity added or pulled, sellers appearing).
10. The headline is one line, under 90 characters, no hype words. Never use long dashes.`;

function packageText(symbol: string, evidence: Evidence[], flags: RiskFlag[], gaps: string[], scores: Record<string, number | null>, composite: number, confidence: number, context: string[] = []) {
  const lines = evidence.slice(0, 220).map((e) => {
    const src = getSource(e.sourceId);
    return `[${e.id}] ${e.label} = ${e.display}${e.method ? ` (method: ${e.method})` : ""} (source: ${src?.provider ?? "?"} ${src?.endpoint ?? ""})`;
  });
  return `TOKEN: ${symbol}
COMPOSITE SCORE: ${composite.toFixed(3)} (−1 bearish … +1 bullish), CONFIDENCE ${(confidence * 100).toFixed(0)}%
FAMILY SCORES: ${Object.entries(scores).map(([k, v]) => `${k}=${v === null ? "n/a" : v.toFixed(2)}`).join(", ")}

RISK FLAGS:
${flags.length ? flags.map((f) => `- [${f.severity}] ${f.code}: ${f.message} (evidence: ${f.evidence.join(", ") || "-"})`).join("\n") : "- none"}

GAPS (unavailable data, do not invent):
${gaps.length ? gaps.map((g) => `- ${g}`).join("\n") : "- none"}

ANALYST NOTES (computed by the agents from the evidence; use them to understand, cite the evidence ids):
${context.length ? context.map((c) => `- ${c}`).join("\n") : "- none"}

EVIDENCE:
${lines.join("\n")}`;
}

export async function writeMemo(args: { runId: string; symbol: string; evidence: Evidence[]; flags: RiskFlag[]; gaps: string[]; scores: Record<string, number | null>; composite: number; confidence: number; context?: string[] }): Promise<Memo> {
  const { evidence } = args;
  if (llmState.enabled) {
    try {
      bus.emitEvent({ agent: "arbiter", runId: args.runId, type: "thought", text: `writing the research memo from ${Math.min(evidence.length, 160)} evidence items`, provider: "openrouter" });
      const { data: draft, model } = await jsonComplete(SYSTEM, packageText(args.symbol, evidence, args.flags, args.gaps, args.scores, args.composite, args.confidence, args.context ?? []), MemoSchema, "provenance_memo");
      // house style: no long dashes in anything a person reads
      const tidy = (t: string) => t.replace(/s*[—–]s*/g, ", ").replace(/s+-s+/g, ", ").replace(/s+,/g, ",").replace(/,(s*,)+/g, ",").replace(/,s{2,}/g, ", ").trim();
      draft.headline = tidy(draft.headline);
      draft.thesis = tidy(draft.thesis);
      draft.invalidation = tidy(draft.invalidation);
      draft.what_would_change_my_mind = tidy(draft.what_would_change_my_mind);
      draft.catalysts = draft.catalysts.map(tidy);
      draft.watch = (draft.watch ?? []).map(tidy);
      if (draft.scenarios) draft.scenarios = { bull: tidy(draft.scenarios.bull), base: tidy(draft.scenarios.base), bear: tidy(draft.scenarios.bear) };
      for (const c of draft.claims) c.text = tidy(c.text);
      const v = verifyClaims(draft.claims, evidence);
      const hasBlock = args.flags.some((f) => f.severity === "block");
      bus.emitEvent({ agent: "arbiter", runId: args.runId, type: "thought", text: `fact check: ${v.claims.filter((c) => c.verified).length} of ${v.claims.length} claims match the evidence` });
      return {
        headline: draft.headline,
        stance: hasBlock ? "avoid" : draft.stance,
        thesis: draft.thesis,
        claims: v.claims.map((c, i) => ({ ...c, kind: draft.claims[i].kind })),
        catalysts: draft.catalysts,
        invalidation: draft.invalidation,
        changeMind: draft.what_would_change_my_mind,
        scenarios: draft.scenarios,
        watch: draft.watch,
        grounding: v.score,
        author: "llm",
        model,
      };
    } catch (e: any) {
      bus.emitEvent({ agent: "arbiter", runId: args.runId, type: "error", text: "the writer was unavailable, so the memo was built straight from the evidence" });
    }
  }
  return deterministicMemo(args);
}

/** Template memo assembled only from evidence, used when no LLM key is configured or the call fails. */
export function deterministicMemo(args: { symbol: string; evidence: Evidence[]; flags: RiskFlag[]; gaps: string[]; scores: Record<string, number | null>; composite: number; confidence: number }): Memo {
  const ev = (key: string) => args.evidence.find((e) => e.key === key);
  const claims: { text: string; evidence_ids: string[]; kind: string }[] = [];
  const add = (kind: string, keys: string[], fmt: (...e: Evidence[]) => string) => {
    const es = keys.map(ev);
    if (es.every((e) => e && e.value !== null)) claims.push({ kind, text: fmt(...(es as Evidence[])), evidence_ids: (es as Evidence[]).map((e) => e.id) });
  };
  add("context", ["liquidity_usd", "volume_24h"], (l, v) => `Pool liquidity is ${l.display} against ${v.display} of 24h volume.`);
  add(args.scores.flow && args.scores.flow > 0 ? "bull" : "bear", ["buy_ratio_1h", "vol_accel"], (b, a) => `Buys are ${b.display} of 1h trades with volume running at ${a.display}× the 24h pace.`);
  add("context", ["ta_confluence"], (c) => `Multi timeframe chart confluence scores ${c.display} on a −1…+1 scale.`);
  add("context", ["ema_stack_1h", "rsi_1h"], (s, r) => `On the 1h chart: ${s.display}, RSI(14) at ${r.display}.`);
  add("context", ["structure_4h"], (s) => `4h market structure reads ${s.display}.`);
  add("risk", ["rpc_mint_authority", "rpc_freeze_authority"], (m, f) => `Onchain mint authority: ${m.display}; freeze authority: ${f.display}.`);
  add("risk", ["top10_pct"], (t) => `Top 10 holders control ${t.display} of supply.`);
  add("context", ["gt_score"], (g) => `GeckoTerminal trust score is ${g.display}.`);
  add(args.scores.relative && args.scores.relative > 0 ? "bull" : "bear", ["rs_vs_sol"], (r) => `Relative strength vs SOL over 24h is ${r.display}.`);
  add("context", ["tape_net_usd"], (t) => `Net taker flow on the recent tape is ${t.display}.`);
  add("context", ["jup_gap_bps"], (g) => `Jupiter's executable price deviates ${g.display} from CoinGecko's reference.`);
  for (const f of args.flags.filter((x) => x.severity === "block")) claims.push({ kind: "risk", text: `Blocked: ${f.message}.`, evidence_ids: f.evidence });
  const v = verifyClaims(claims, args.evidence);
  const hasBlock = args.flags.some((f) => f.severity === "block");
  const stance = hasBlock ? "avoid" : args.composite > 0.15 && args.confidence >= 0.45 ? "long" : args.composite < -0.15 ? "avoid" : "watch";
  return {
    headline: `${args.symbol}: ${stance === "long" ? "constructive setup" : stance === "avoid" ? "avoid" : "watch"}, composite ${args.composite >= 0 ? "+" : ""}${args.composite.toFixed(2)}, ${(args.confidence * 100).toFixed(0)}% confidence`,
    stance,
    thesis: hasBlock ? "Hard risk policy blocks this token regardless of chart or flow." : "Built straight from the evidence, line by line.",
    claims: v.claims.map((c, i) => ({ ...c, kind: claims[i].kind })),
    catalysts: [],
    invalidation: ev("ta_confluence") ? "Confluence flips sign or a blocking flag appears." : "n/a",
    changeMind: "New blocking risk flag, liquidity drop below policy, or multi timeframe confluence reversal.",
    grounding: v.score,
    author: "deterministic",
  };
}
