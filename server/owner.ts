import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Who a piece of work belongs to. Every browser sends an anonymous id; research, Launch Radar and Scout
 * runs, missions and patrols started from that browser are tagged with it, and only that browser can
 * list them or see their live activity. Nothing here identifies a person.
 */
export const ownerCtx = new AsyncLocalStorage<string>();

/** The browser the current request (or the background work it started) belongs to. */
export const currentOwner = (): string | null => ownerCtx.getStore() ?? null;

const runOwners = new Map<string, string>();

/** Record that a run belongs to an owner. Returns false when the id is already taken by someone else. */
export function claimRun(runId: string | null | undefined, owner: string | null = currentOwner()): boolean {
  if (!runId || !owner) return true;
  const had = runOwners.get(runId);
  if (had && had !== owner) return false;
  runOwners.set(runId, owner);
  if (runOwners.size > 50_000) runOwners.delete(runOwners.keys().next().value!);
  return true;
}

/** Owner of a run id. Child runs share their parent's prefix (msn_abc_r0 belongs to msn_abc). */
export function runOwner(runId: string | null | undefined): string | undefined {
  if (!runId) return undefined;
  const direct = runOwners.get(runId);
  if (direct) return direct;
  const parts = runId.split("_");
  for (let n = parts.length - 1; n >= 2; n--) {
    const o = runOwners.get(parts.slice(0, n).join("_"));
    if (o) return o;
  }
  return undefined;
}
