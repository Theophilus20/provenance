import { z } from "zod";
import { streamComplete, llmState, type ORMessage, type ORTool } from "./openrouter.ts";
import { analyze, resolveTarget, scanOnce } from "../agents/orchestrator.ts";
import { CG } from "../coingecko/endpoints.ts";
import { readChart, toCandles, TIMEFRAMES, type TF } from "../ta/engine.ts";
import { depthProbe } from "../solana/jupiter.ts";
import { getSignal, performance as perf } from "../store/signals.ts";
import { getSource } from "../lineage.ts";
import { agentContext, bus } from "../bus.ts";

const SYSTEM = `You are Provenance, a grounded research analyst for long tail Solana tokens, speaking to a trader.
You have tools that call CoinGecko / GeckoTerminal, Solana RPC and Jupiter through Provenance's agent team. Every tool result carries evidence ids like [ev_xxx] or source ids like [src_xxx].

Hard rules:
- Never state a number that did not come from a tool result in this conversation. If you don't have it, call a tool or say it's unavailable.
- Cite evidence inline in square brackets right after the claim, e.g. "liquidity is $1.2M [ev_ab12]".
- Blocking risk flags (mint/freeze authority, honeypot, price gap, thin liquidity) override any bullish read, say so plainly.
- You are not a licensed financial adviser; frame output as research, not personal advice.
- Be concise: short paragraphs or tight bullets. No hype.`;

const tools: ORTool[] = [
  { type: "function", function: { name: "analyze_token", description: "Run the full multi-agent analysis (chart, security, flow, narrative, execution check) on a Solana token by symbol, name, mint or pool address. Returns verdict, scores, flags, plan and key evidence with ids. Takes ~15-40s.", parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } } },
  { type: "function", function: { name: "read_chart", description: "Read one timeframe of a token's chart: indicators, structure, S/R levels, patterns, self-backtested edges.", parameters: { type: "object", properties: { query: { type: "string" }, timeframe: { type: "string", enum: Object.keys(TIMEFRAMES) } }, required: ["query", "timeframe"] } } },
  { type: "function", function: { name: "scan_market", description: "Scan Solana pools (trending, new, top volume, megafilter) and return ranked candidates.", parameters: { type: "object", properties: { min_liquidity_usd: { type: "number" }, min_volume_24h_usd: { type: "number" }, max_age_hours: { type: "number" } } } } },
  { type: "function", function: { name: "market_context", description: "Global crypto market, SOL/BTC moves, trending coins, top categories and latest AI insights.", parameters: { type: "object", properties: {} } } },
  { type: "function", function: { name: "execution_check", description: "Probe Jupiter executable price vs CoinGecko reference at several USD sizes for a token.", parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } } },
  { type: "function", function: { name: "get_signal", description: "Fetch a stored signal by id (verdict, memo, evidence).", parameters: { type: "object", properties: { signal_id: { type: "string" } }, required: ["signal_id"] } } },
  { type: "function", function: { name: "source_lineage", description: "Show where an evidence/source id came from: endpoint, params, timestamp.", parameters: { type: "object", properties: { source_id: { type: "string" } }, required: ["source_id"] } } },
  { type: "function", function: { name: "track_record", description: "Provenance's own scored performance: hit rates per horizon, calibration, learned family weights.", parameters: { type: "object", properties: {} } } },
];

const Inputs: Record<string, z.ZodTypeAny> = {
  analyze_token: z.object({ query: z.string().min(1) }),
  read_chart: z.object({ query: z.string().min(1), timeframe: z.enum(Object.keys(TIMEFRAMES) as [TF, ...TF[]]) }),
  scan_market: z.object({ min_liquidity_usd: z.number().optional(), min_volume_24h_usd: z.number().optional(), max_age_hours: z.number().optional() }),
  market_context: z.object({}).passthrough(),
  execution_check: z.object({ query: z.string().min(1) }),
  get_signal: z.object({ signal_id: z.string() }),
  source_lineage: z.object({ source_id: z.string() }),
  track_record: z.object({}).passthrough(),
};

const compactEv = (evs: any[], n = 40) => evs.slice(0, n).map((e) => `[${e.id}] ${e.label}: ${e.display}`).join("\n");

async function runTool(name: string, args: any): Promise<string> {
  switch (name) {
    case "analyze_token": {
      const r: any = await analyze(args.query, { origin: "chat" });
      if (!r.ok) return `error: ${r.error}`;
      const s = r.signal;
      return [
        `signal ${s.signalId} · ${s.target.symbol} (${s.target.mint}) pool ${s.target.pool} on ${s.target.dex}`,
        `VERDICT ${s.fusion.verdict} · direction ${s.fusion.direction} · composite ${s.fusion.composite} · confidence ${s.fusion.confidence}`,
        `family scores: ${s.fusion.contributions.map((c: any) => `${c.family}=${c.score ?? "n/a"}`).join(", ")}`,
        `flags: ${s.flags.map((f: any) => `[${f.severity}] ${f.code}: ${f.message}`).join(" | ") || "none"}`,
        `gaps: ${s.gaps.join(" | ") || "none"}`,
        s.plan ? `plan (${s.agents.chartist.details.primaryTf}): entry ${s.plan.entry}, stop ${s.plan.stop} (${s.plan.stopBasis}), targets ${s.plan.targets.map((t: any) => `${t.price} [${t.basis}, ${t.r}R]`).join("; ")}` : "plan: n/a",
        `sizing: $${s.agents.executor?.details?.sizing?.recommendedUsd ?? "n/a"} (${(s.agents.executor?.details?.sizing?.basis ?? []).join(", ")})`,
        `memo headline: ${s.memo.headline} (grounding ${s.memo.grounding})`,
        `evidence:\n${compactEv(s.evidence, 60)}`,
      ].join("\n");
    }
    case "read_chart": {
      const res = await resolveTarget(args.query);
      if ("error" in res) return `error: ${res.error}`;
      const spec = TIMEFRAMES[args.timeframe as TF];
      const o = await CG.poolOhlcv(res.pool.address, spec.timeframe, spec.aggregate);
      if (!o.ok) return `error: ${o.error}`;
      const rd = readChart(toCandles(o.data?.data?.attributes?.ohlcv_list ?? []), args.timeframe);
      if (!rd) return "not enough candles to read this timeframe";
      return `[${o.source!.id}] ${res.pool.baseSymbol} ${args.timeframe} chart (${rd.bars} candles):\nscore ${rd.score} (${rd.bias}), components ${JSON.stringify(rd.components)}\n${rd.notes.join("\n")}`;
    }
    case "scan_market": {
      const rep: any = await scanOnce({ minLiquidityUsd: args.min_liquidity_usd ?? 50_000, minVolume24hUsd: args.min_volume_24h_usd ?? 100_000, maxAgeHours: args.max_age_hours, limit: 10 });
      const c = rep.details?.candidates ?? [];
      return `${rep.summary}\n` + c.map((x: any, i: number) => `${i + 1}. ${x.baseSymbol} (${x.baseMint}) liq $${Math.round(x.reserveUsd)} vol24 $${Math.round(x.volume.h24 ?? 0)} 1h ${x.change.h1}% prescore ${x.prescore} [${x.sourceIds[0]}], ${x.why.join("; ")}`).join("\n");
    }
    case "market_context": {
      const [g, p, t, ins] = await Promise.all([CG.global(), CG.simplePrice(["solana", "bitcoin", "ethereum"]), CG.trending(), CG.insights({ per_page: 5 })]);
      const lines = [];
      if (g.ok) lines.push(`[${g.source!.id}] total mcap 24h ${g.data.data.market_cap_change_percentage_24h_usd?.toFixed(2)}%, BTC dom ${g.data.data.market_cap_percentage?.btc?.toFixed(1)}%`);
      if (p.ok) lines.push(`[${p.source!.id}] SOL $${p.data.solana?.usd} (${p.data.solana?.usd_24h_change?.toFixed(2)}%), BTC $${p.data.bitcoin?.usd} (${p.data.bitcoin?.usd_24h_change?.toFixed(2)}%)`);
      if (t.ok) lines.push(`[${t.source!.id}] trending: ${(t.data.coins ?? []).slice(0, 10).map((c: any) => c.item.symbol).join(", ")}`);
      if (ins.ok) lines.push(`[${ins.source!.id}] insights: ${(Array.isArray(ins.data) ? ins.data : []).map((x: any) => x.title).join(" | ")}`);
      else lines.push(`insights unavailable: ${ins.error}`);
      return lines.join("\n");
    }
    case "execution_check": {
      const res = await resolveTarget(args.query);
      if ("error" in res) return `error: ${res.error}`;
      const ref = await CG.onchainTokenPrice([res.pool.baseMint]);
      const refPrice = Number(ref.data?.data?.attributes?.token_prices?.[res.pool.baseMint]) || null;
      const d = await depthProbe(res.pool.baseMint, res.decimals, refPrice);
      return `[${ref.source?.id}] CoinGecko ref ${refPrice}\n` + d.map((x) => `[${x.sourceId}] $${x.sizeUsd}: eff ${x.effPriceUsd} gap ${x.gapBps?.toFixed(1)} bps ${x.error ?? ""}`).join("\n");
    }
    case "get_signal": {
      const s = getSignal(args.signal_id);
      if (!s) return "not found";
      return `${s.symbol} ${s.verdict} composite ${s.score} confidence ${s.confidence}\n${s.payload.memo?.headline}\n${compactEv(s.payload.evidence ?? [])}`;
    }
    case "source_lineage": {
      const s = getSource(args.source_id);
      if (!s) return "unknown source id";
      return `${s.id}: ${s.provider} ${s.endpoint} params ${JSON.stringify(s.params)} fetched ${new Date(s.fetchedAt).toISOString()} status ${s.status} latency ${s.latencyMs}ms`;
    }
    case "track_record":
      return JSON.stringify(perf());
  }
  return `unknown tool ${name}`;
}

/** Streamed tool-calling loop over OpenRouter. `emit` pushes SSE events to the browser. */
export async function chat(history: { role: "user" | "assistant"; content: string }[], emit: (ev: { type: string; [k: string]: unknown }) => void) {
  if (!llmState.enabled) {
    emit({ type: "error", message: "Set OPENROUTER_API_KEY (and optionally OPENROUTER_MODEL) in .env to enable the analyst. All analysis features work without it." });
    return;
  }
  const messages: ORMessage[] = [{ role: "system", content: SYSTEM }, ...history.slice(-16).map((m) => ({ role: m.role, content: m.content }) as ORMessage)];
  const runId = "chat_" + Date.now().toString(36);
  for (let step = 0; step < 8; step++) {
    const r = await streamComplete({ messages, tools, temperature: 0.3, max_tokens: 4000 }, (delta) => emit({ type: "text", delta }));
    if (!r.toolCalls.length) {
      emit({ type: "done", model: r.model });
      return;
    }
    messages.push({ role: "assistant", content: r.content || null, tool_calls: r.toolCalls });
    const results = await Promise.all(
      r.toolCalls.map(async (tc) => {
        let args: unknown;
        try {
          args = JSON.parse(tc.function.arguments || "{}");
        } catch {
          return { tc, out: `INVALID_JSON arguments: ${tc.function.arguments.slice(0, 200)}` };
        }
        const schema = Inputs[tc.function.name];
        const parsed = schema ? schema.safeParse(args) : null;
        if (!parsed || !parsed.success) return { tc, out: `invalid arguments for ${tc.function.name}: ${parsed?.error?.message ?? "unknown tool"}` };
        emit({ type: "tool", name: tc.function.name, args: parsed.data });
        bus.emitEvent({ agent: "arbiter", runId, type: "thought", text: `analyst tool → ${tc.function.name}(${JSON.stringify(parsed.data).slice(0, 80)})` });
        try {
          const out = await agentContext.run({ agent: "arbiter", runId }, () => runTool(tc.function.name, parsed.data));
          emit({ type: "tool_result", name: tc.function.name, preview: out.slice(0, 280) });
          return { tc, out };
        } catch (e: any) {
          return { tc, out: `tool error: ${e?.message ?? e}` };
        }
      }),
    );
    for (const { tc, out } of results) messages.push({ role: "tool", tool_call_id: tc.id, content: out.slice(0, 24_000) });
  }
  emit({ type: "done" });
}
