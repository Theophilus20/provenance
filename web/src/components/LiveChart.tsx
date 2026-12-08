import { useEffect, useRef, useState } from "react";
import CgCredit from "./CgCredit";
import { createChart, AreaSeries, CandlestickSeries, HistogramSeries, LineSeries, createSeriesMarkers, ColorType, CrosshairMode, LineStyle, type IChartApi, type ISeriesApi, type IPriceLine, type UTCTimestamp, type SeriesMarker, type Time, type Logical } from "lightweight-charts";
import { useStore } from "../lib/store";
import { PixelCrew } from "../lib/pixelCrew";

const TFS = ["1m", "5m", "15m", "1h", "4h", "1d"] as const;
export type TF = (typeof TFS)[number];

function ema(x: number[], n: number) {
  const out: (number | null)[] = new Array(x.length).fill(null);
  if (x.length < n) return out;
  const k = 2 / (n + 1);
  let prev = x.slice(0, n).reduce((a, b) => a + b, 0) / n;
  out[n - 1] = prev;
  for (let i = n; i < x.length; i++) out[i] = prev = x[i] * k + prev * (1 - k);
  return out;
}

const css = (v: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

export default function LiveChart({ pool, mint, onReading, onTrade, onStats, onStatus }: { pool: string; mint: string; onReading?: (r: any) => void; onTrade?: (t: any) => void; onStats?: (s: any) => void; onStatus?: (s: { via: string; n: number; sourceId: string | null }) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const theme = useStore((s) => s.theme);
  const prefs = useStore((s) => s.prefs);
  const setPrefs = useStore((s) => s.setPrefs);
  const [tf, setTf] = useState<TF>(prefs.defaultTf);
  const mode = prefs.chartMode;
  const overlays = prefs.overlays;
  const setMode = (m: "area" | "candles") => setPrefs({ chartMode: m });
  const setOverlays = (o: boolean) => setPrefs({ overlays: o });
  const crewCanvas = useRef<HTMLCanvasElement>(null);
  const crewRef = useRef<PixelCrew | null>(null);
  const [crewStatus, setCrewStatus] = useState<Record<string, string>>({});
  const cb = useRef({ onReading, onTrade, onStats, onStatus });
  cb.current = { onReading, onTrade, onStats, onStatus };

  useEffect(() => {
    if (!el.current) return;
    const up = css("--up"), down = css("--down"), muted = css("--muted"), line = css("--line"), accent = css("--accent"), faint = css("--faint");
    const chart: IChartApi = createChart(el.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: muted, fontFamily: "Inter, sans-serif", fontSize: 11, attributionLogo: false, panes: { separatorColor: line, separatorHoverColor: line } },
      grid: { vertLines: { visible: false }, horzLines: { color: line, style: LineStyle.Solid } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.1, bottom: 0.22 } },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 4 },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: faint, labelBackgroundColor: css("--text") }, horzLine: { color: faint, labelBackgroundColor: css("--text") } },
    });
    let main: ISeriesApi<"Candlestick"> | ISeriesApi<"Area">;
    let data: { t: number; o: number; h: number; l: number; c: number; v: number }[] = [];
    if (mode === "candles") main = chart.addSeries(CandlestickSeries, { upColor: up, downColor: down, borderVisible: false, wickUpColor: up, wickDownColor: down });
    else main = chart.addSeries(AreaSeries, { lineColor: up, topColor: up + "40", bottomColor: up + "00", lineWidth: 2, priceLineVisible: false });
    const vol = chart.addSeries(HistogramSeries, { priceFormat: { type: "volume" }, priceScaleId: "vol", lastValueVisible: false, priceLineVisible: false });
    vol.priceScale().applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
    const e21 = chart.addSeries(LineSeries, { color: accent, lineWidth: 1, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false, visible: overlays });
    const e50 = chart.addSeries(LineSeries, { color: css("--warn"), lineWidth: 1, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false, visible: overlays });
    const markers = createSeriesMarkers(main as ISeriesApi<"Candlestick">, []);
    let lines: IPriceLine[] = [];
    let n = 0;
    const crew = crewCanvas.current
      ? new PixelCrew(crewCanvas.current, {
          // the chart only maps whole bar indexes, so interpolate between neighbours for smooth motion
          x: (i) => {
            const ts = chart.timeScale();
            const a = Math.floor(i), b = a + 1, f = i - a;
            const xa = ts.logicalToCoordinate(a as Logical), xb = ts.logicalToCoordinate(b as Logical);
            if (xa === null || xb === null) return null;
            return xa + (xb - xa) * f;
          },
          y: (p) => main.priceToCoordinate(p),
          data: () => data,
          visible: () => chart.timeScale().getVisibleLogicalRange(),
          colors: () => ({ text: css("--text"), muted: css("--muted"), surface: css("--surface"), line: css("--line-2"), up, down, accent, dark: document.documentElement.dataset.theme === "dark" }),
        })
      : null;
    if (crew) {
      crew.onStatus = setCrewStatus;
      crew.enabled = useStore.getState().prefs.crew;
      crew.speed = useStore.getState().prefs.crewSpeed;
    }
    crewRef.current = crew;
    let sourceId: string | null = null;

    const setPrecision = (p: number) => {
      const d = p >= 1 ? 4 : Math.min(12, Math.max(4, Math.ceil(-Math.log10(p)) + 3));
      for (const s of [main, e21, e50]) s.applyOptions({ priceFormat: { type: "price", precision: d, minMove: 10 ** -d } });
    };
    const point = (k: (typeof data)[number]) => (mode === "candles" ? { time: k.t as UTCTimestamp, open: k.o, high: k.h, low: k.l, close: k.c } : { time: k.t as UTCTimestamp, value: k.c });
    const volPt = (k: (typeof data)[number]) => ({ time: k.t as UTCTimestamp, value: k.v, color: (k.c >= k.o ? up : down) + "45" });
    const recolorArea = () => {
      if (mode !== "area" || data.length < 2) return;
      const c = data.at(-1)!.c >= data[0].c ? up : down;
      (main as ISeriesApi<"Area">).applyOptions({ lineColor: c, topColor: c + "38", bottomColor: c + "00" });
    };
    const redrawIndicators = () => {
      const cl = data.map((k) => k.c);
      const a = ema(cl, 21), b = ema(cl, 50);
      e21.setData(data.flatMap((k, i) => (a[i] === null ? [] : [{ time: k.t as UTCTimestamp, value: a[i]! }])));
      e50.setData(data.flatMap((k, i) => (b[i] === null ? [] : [{ time: k.t as UTCTimestamp, value: b[i]! }])));
    };
    const applyReading = (rd: any) => {
      if (!rd) return;
      cb.current.onReading?.(rd);
      crew?.onReading(rd);
      for (const l of lines) main.removePriceLine(l);
      lines = [];
      if (!overlays) return markers.setMarkers([]);
      if (useStore.getState().prefs.crew) {
        // the crew draws the levels itself; keep only pattern markers off to avoid clutter
        markers.setMarkers([]);
        return;
      }
      (rd.levels?.supports ?? []).slice(0, 2).forEach((z: any, i: number) => lines.push(main.createPriceLine({ price: z.price, color: up + "99", lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: i === 0, title: `Support · ${z.touches}×` })));
      (rd.levels?.resistances ?? []).slice(0, 2).forEach((z: any, i: number) => lines.push(main.createPriceLine({ price: z.price, color: down + "99", lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: i === 0, title: `Resistance · ${z.touches}×` })));
      if (rd.levels?.poc) lines.push(main.createPriceLine({ price: rd.levels.poc, color: faint, lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: false, title: "POC" }));
      const ms: SeriesMarker<Time>[] = (rd.patterns ?? [])
        .filter((p: any) => data.some((k) => k.t === p.t))
        .map((p: any) => ({ time: p.t as UTCTimestamp, position: p.dir === "bear" ? "aboveBar" : "belowBar", color: p.dir === "bull" ? up : p.dir === "bear" ? down : muted, shape: p.dir === "bull" ? "arrowUp" : p.dir === "bear" ? "arrowDown" : "circle", text: p.name.replace(/ \(.*\)/, "") }));
      ms.sort((x, y) => (x.time as number) - (y.time as number));
      markers.setMarkers(ms);
    };
    const status = (via: string) => cb.current.onStatus?.({ via, n, sourceId });

    const es = new EventSource(`/api/live/${pool}?mint=${mint}&tf=${tf}`);
    es.addEventListener("seed", (m) => {
      const d = JSON.parse((m as MessageEvent).data);
      data = d.candles;
      sourceId = d.sourceId;
      if (data.length) setPrecision(data.at(-1)!.c);
      main.setData(data.map(point) as any);
      vol.setData(data.map(volPt));
      recolorArea();
      redrawIndicators();
      if (data.length > 170) chart.timeScale().setVisibleLogicalRange({ from: data.length - 160, to: data.length + 6 } as any);
      else chart.timeScale().fitContent();
      applyReading(d.reading);
      status("Snapshot");
    });
    es.addEventListener("candle", (m) => {
      const k = JSON.parse((m as MessageEvent).data);
      const lastK = data.at(-1);
      let isNew = false;
      if (lastK && k.t === lastK.t) data[data.length - 1] = k;
      else if (!lastK || k.t > lastK.t) {
        data.push(k);
        isNew = true;
      } else return;
      crew?.onCandle(k, isNew);
      main.update(point(k) as any);
      vol.update(volPt(k));
      redrawIndicators();
      n++;
      status(k.via === "ws" ? "Streaming" : "Live");
    });
    es.addEventListener("reading", (m) => applyReading(JSON.parse((m as MessageEvent).data)));
    es.addEventListener("trade", (m) => {
      const tr = JSON.parse((m as MessageEvent).data);
      crew?.onTrade(tr);
      cb.current.onTrade?.(tr);
    });
    es.addEventListener("stats", (m) => cb.current.onStats?.(JSON.parse((m as MessageEvent).data)));
    return () => {
      es.close();
      crew?.destroy();
      chart.remove();
    };
  }, [pool, mint, tf, mode, overlays, theme]);
  useEffect(() => {
    if (crewRef.current) {
      crewRef.current.enabled = prefs.crew;
      crewRef.current.speed = prefs.crewSpeed;
    }
  }, [prefs.crew, prefs.crewSpeed]);

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
        <div className="seg">
          <button className={mode === "area" ? "on" : ""} onClick={() => setMode("area")}>Price</button>
          <button className={mode === "candles" ? "on" : ""} onClick={() => setMode("candles")}>Candles</button>
        </div>
        <button className={`btn xs ${prefs.crew ? "" : "ghost"}`} onClick={() => setPrefs({ crew: !prefs.crew })} title="Agents reading the chart live">
          <span className="dot" style={{ background: prefs.crew ? "var(--up)" : "var(--faint)" }} /> Live agents
        </button>
        <button className={`btn xs ${overlays ? "" : "ghost"}`} onClick={() => setOverlays(!overlays)} title="EMA lines and pattern markers">
          <span className="dot" style={{ background: overlays ? "var(--accent)" : "var(--faint)" }} /> Indicators
        </button>
        <div className="seg" style={{ marginLeft: "auto" }}>
          {TFS.map((t) => (
            <button key={t} className={tf === t ? "on" : ""} onClick={() => setTf(t)}>
              {t.toUpperCase()}
            </button>
          ))}
        </div>
      </div>
      <div className="chart-wrap">
        <div ref={el} style={{ position: "absolute", inset: 0 }} />
        <canvas ref={crewCanvas} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none", zIndex: 3 }} />
      </div>
      <div className="cg-row"><CgCredit label="Price data by" /></div>
      {prefs.crew && Object.keys(crewStatus).length > 0 && (
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginTop: 10, fontSize: 12 }} className="muted">
          {[["Chartist", "#7c5cff", crewStatus.chartist], ["Sentinel", "#e5484d", crewStatus.sentinel], ["Flow", "#0fa968", crewStatus.flow], ["Arbiter", "#d97706", crewStatus.arbiter]].map(([n, c, v]) => (
            <span key={n} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
              <span style={{ width: 8, height: 8, background: c, display: "inline-block", imageRendering: "pixelated" }} />
              <b style={{ color: "var(--text)", fontWeight: 600 }}>{n}</b> {v}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
