/**
 * Research one token from the command line, without the web app.
 *   npm run agent -- BONK
 *   npm run agent -- <mint or pool address>
 * Prints the verdict, the safety gate and the memo's headline, and saves the verdict like the app does.
 */
import { analyze } from "../server/agents/orchestrator.ts";

const query = process.argv.slice(2).join(" ").trim();
if (!query) {
  console.log("Usage: npm run agent -- <symbol, name, mint or pool address>");
  process.exit(1);
}

const r: any = await analyze(query, { runId: "cli_" + Date.now().toString(36), origin: "user" });
if (!r.ok) {
  console.log(`Could not research "${query}": ${r.error}`);
  process.exit(1);
}
const s = r.signal;
console.log(`\n${s.target.symbol} (${s.target.mint})`);
console.log(`Verdict: ${s.fusion.verdict}   score ${s.fusion.composite}   confidence ${s.fusion.confidence}`);
for (const line of s.fusion.reasons ?? []) console.log(`  ${line}`);
if (s.memo?.headline) console.log(`\n${s.memo.headline}`);
const hp = s.evidence.find((e: any) => e.key === "honeypot_check");
if (hp) console.log(`Honeypot check: ${hp.value}`);
console.log(`\nSaved as ${s.signalId}, ${s.evidence.length} evidence items from ${Array.isArray(s.sources) ? s.sources.length : Object.keys(s.sources ?? {}).length} sources, ${s.ms} ms`);
process.exit(0);
