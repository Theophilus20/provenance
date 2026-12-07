import { test } from "node:test";
import assert from "node:assert/strict";
import { rulePlan } from "../server/agents/missions.ts";

test("research missions extract the token", () => {
  assert.deepEqual(rulePlan("Research BONK")?.targets, ["BONK"]);
  assert.equal(rulePlan("Is $WIF safe to buy right now?")?.targets[0], "WIF");
});

test("compare missions extract several tokens", () => {
  const p = rulePlan("Compare WIF and POPCAT");
  assert.equal(p?.type, "research");
  assert.deepEqual(p?.targets, ["WIF", "POPCAT"]);
});

test("patrol missions parse liquidity and age rules", () => {
  const p = rulePlan("Patrol new pools under 24h with $50k liquidity");
  assert.equal(p?.type, "patrol");
  assert.equal(p?.rules.minLiquidityUsd, 50000);
  assert.equal(p?.rules.maxAgeHours, 24);
});

test("audit and launch missions are recognised", () => {
  assert.equal(rulePlan("Score our past signals")?.type, "audit");
  assert.equal(rulePlan("Find new launches from the last 12h")?.type, "launches");
});
