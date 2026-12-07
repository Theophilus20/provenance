/**
 * Score every verdict whose horizon has passed against what the market actually did.
 *   npm run evaluate
 * The server also does this every minute; this runs it once on demand.
 */
import { evaluateDue } from "../server/agents/auditor.ts";

const { evaluated, results } = await evaluateDue();
console.log(`Scored ${evaluated} past verdict${evaluated === 1 ? "" : "s"}.`);
for (const r of results.slice(0, 20)) console.log(" ", JSON.stringify(r).slice(0, 160));
process.exit(0);
