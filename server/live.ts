import { CG } from "./coingecko/endpoints.ts";
import { live, watchPool, type Candle as LiveCandle, type Trade, type PoolStats, type TokenTick } from "./coingecko/stream.ts";
import { readChart, toCandles, TIMEFRAMES, type TF } from "./ta/engine.ts";
import type { Candle } from "./ta/indicators.ts";

/**
 * Live chart session: seeds a timeframe from REST OHLCV, then folds every streamed
 * 1m candle (WebSocket G3 or REST poll) into the current bar and rereads the chart
 * (indicators, structure, levels, patterns) at most every 1.5s.
 */
export function openLiveChart(pool: string, mint: string | undefined, tf: TF, send: (event: string, data: unknown) => void) {
  const spec = TIMEFRAMES[tf];
  let candles: Candle[] = [];
  let seededUntil = 0;
  const minuteVol = new Map<number, number>();
  let closed = false;
  let lastRead = 0;
  let pendingRead: NodeJS.Timeout | null = null;
  let seedSourceId: string | null = null;

  const reread = () => {
    if (closed) return;
    const now = Date.now();
    if (now - lastRead < 1500) {
      if (!pendingRead) pendingRead = setTimeout(() => ((pendingRead = null), reread()), 1500 - (now - lastRead));
      return;
    }
    lastRead = now;
    const rd = readChart(candles, tf);
    if (!rd) return;
    const { series: _s, ...lite } = rd;
    send("reading", { ...lite, seedSourceId, at: now });
  };

  (async () => {
    const res = await CG.poolOhlcv(pool, spec.timeframe, spec.aggregate);
    if (closed) return;
    if (!res.ok) {
      send("error", { message: res.error });
      return;
    }
    candles = toCandles(res.data?.data?.attributes?.ohlcv_list ?? []);
    seedSourceId = res.source?.id ?? null;
    seededUntil = candles.at(-1)?.t ?? 0;
    const rd = readChart(candles, tf);
    send("seed", { candles, reading: rd, sourceId: seedSourceId, meta: res.data?.meta ?? null });
    lastRead = Date.now();
  })();

  const onCandle = (k: LiveCandle) => {
    if (!candles.length || k.interval !== "1m" || !Number.isFinite(k.c)) return;
    const bucket = Math.floor(k.t / spec.barSec) * spec.barSec;
    const lastC = candles.at(-1)!;
    // volume: only count minutes that arrived after the REST seed
    let addVol = 0;
    if (k.t >= seededUntil + 60 || spec.barSec === 60) {
      const prevV = minuteVol.get(k.t) ?? 0;
      addVol = (k.v ?? 0) - prevV;
      minuteVol.set(k.t, k.v ?? 0);
    }
    if (bucket > lastC.t) {
      candles.push({ t: bucket, o: k.o, h: k.h, l: k.l, c: k.c, v: Math.max(0, k.v ?? 0) });
      if (candles.length > 1200) candles.shift();
    } else if (bucket === lastC.t) {
      lastC.h = Math.max(lastC.h, k.h);
      lastC.l = Math.min(lastC.l, k.l);
      lastC.c = k.c;
      if (spec.barSec === 60) lastC.v = k.v ?? lastC.v;
      else lastC.v += Math.max(0, addVol);
    } else return;
    send("candle", { ...candles.at(-1)!, via: k.via });
    reread();
  };
  const onTrade = (t: Trade) => send("trade", t);
  const onStats = (s: PoolStats) => send("stats", s);
  const onPrice = (p: TokenTick) => send("price", p);

  live.on(`candle:${pool}`, onCandle);
  live.on(`trade:${pool}`, onTrade);
  live.on(`stats:${pool}`, onStats);
  if (mint) live.on(`price:${mint}`, onPrice);
  const unwatch = watchPool(pool, mint);

  return () => {
    closed = true;
    if (pendingRead) clearTimeout(pendingRead);
    live.off(`candle:${pool}`, onCandle);
    live.off(`trade:${pool}`, onTrade);
    live.off(`stats:${pool}`, onStats);
    if (mint) live.off(`price:${mint}`, onPrice);
    unwatch();
  };
}
