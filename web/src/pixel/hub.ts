/** Fan-out of live agent events to every pixel world on screen. */
export type HubEvent = { agent: string; type: string; text: string; data?: any; provider?: string; runId?: string | null; latencyMs?: number };
export const hqListeners = new Set<(e: HubEvent) => void>();
/** History replayed on page load: the room rebuilds its state from it without animating every step. */
export const hqReplayListeners = new Set<(e: HubEvent) => void>();

/** Events that arrive while no Situation Room is on screen, so it can catch up when you come back. */
const backlog: HubEvent[] = [];
const isRunStart = (e: HubEvent) => e.agent === "system" && e.type === "status" && ["start", "scout-start", "radar-start"].includes(e.data?.state);

export function broadcast(e: HubEvent) {
  if (!hqListeners.size) {
    // a new run makes everything before it irrelevant
    if (isRunStart(e)) backlog.length = 0;
    backlog.push(e);
    if (backlog.length > 500) backlog.splice(0, backlog.length - 500);
    return;
  }
  for (const l of hqListeners) l(e);
}

export function broadcastReplay(e: HubEvent) {
  if (!hqReplayListeners.size) {
    if (isRunStart(e)) backlog.length = 0;
    backlog.push(e);
    if (backlog.length > 500) backlog.splice(0, backlog.length - 500);
    return;
  }
  for (const l of hqReplayListeners) l(e);
}

export function drainBacklog(): HubEvent[] {
  return backlog.splice(0, backlog.length);
}
