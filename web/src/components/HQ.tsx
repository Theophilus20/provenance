import { useEffect, useRef } from "react";
import { SituationRoom } from "../pixel/room";
import { drainBacklog, hqListeners, hqReplayListeners } from "../pixel/hub";
import { api, useStore } from "../lib/store";

/** The Situation Room. Every motion is a real event from the server. */
export default function HQ({ height = 500, compact = false }: { height?: number; compact?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const room = new SituationRoom(ref.current);
    room.compact = compact;
    // first visit after a reload: open on the last filed verdict instead of an empty desk
    const s = useStore.getState().signal;
    let alive = true;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const seedFromHistory = (attempt = 0) =>
      api<any>("/api/signals")
        .then((r) => {
          const top = (r.signals ?? r)?.[0];
          if (alive && top && room.standingBy) room.seed({ target: { symbol: top.symbol, name: top.name }, fusion: { verdict: top.verdict, composite: top.score, confidence: top.confidence } });
        })
        // the server may still be starting: try again for about half a minute
        .catch(() => {
          if (alive && attempt < 10) retry = setTimeout(() => seedFromHistory(attempt + 1), 3000);
        });
    if (!room.hasMemory && s?.fusion) room.seed(s);
    else if (!room.hasMemory) seedFromHistory();
    room.catchUp(drainBacklog());
    const on = (e: any) => room.onEvent(e);
    // history from before this page load (a radar or patrol that just finished) rebuilds the desk quietly
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    const onReplay = (e: any) => {
      room.onEvent(e);
      if (settleTimer) clearTimeout(settleTimer);
      settleTimer = setTimeout(() => room.settle(), 50);
    };
    hqListeners.add(on);
    hqReplayListeners.add(onReplay);
    return () => {
      alive = false;
      if (retry) clearTimeout(retry);
      if (settleTimer) clearTimeout(settleTimer);
      hqListeners.delete(on);
      hqReplayListeners.delete(onReplay);
      room.destroy();
    };
  }, [compact]);
  return (
    <div className="hq">
      <canvas ref={ref} style={{ width: "100%", height: typeof window !== "undefined" && window.innerWidth < 640 ? 470 : height, display: "block" }} />
    </div>
  );
}
