import { useEffect, useRef, useState } from "react";
import { rangeLabel, useCleared, type Board, type Range } from "../lib/cleared";

const toLocalInput = (t: number) => {
  const d = new Date(t - new Date().getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
};

/** Time range for a board: presets, a custom date and time, or "only new from now". Personal to this browser. */
export default function TimeFilter({ board, align = "right" }: { board: Board; align?: "left" | "right" }) {
  const range = useCleared((x) => x.ranges[board]);
  const setRange = useCleared((x) => x.setRange);
  const clear = useCleared((x) => x.clear);
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState(() => toLocalInput(Date.now() - 3.6e6));
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", h);
    window.addEventListener("keydown", k);
    return () => {
      document.removeEventListener("mousedown", h);
      window.removeEventListener("keydown", k);
    };
  }, [open]);
  const pick = (r: Range) => {
    setRange(board, r);
    setOpen(false);
  };
  const active = range.kind !== "all";
  const presets: [Range, string][] = [
    [{ kind: "preset", preset: "1h" }, "Last hour"],
    [{ kind: "preset", preset: "today" }, "Today"],
    [{ kind: "preset", preset: "24h" }, "Last 24 hours"],
    [{ kind: "preset", preset: "7d" }, "Last 7 days"],
    [{ kind: "all" }, "All time"],
  ];
  const same = (a: Range, b: Range) => a.kind === b.kind && (a.kind !== "preset" || (b.kind === "preset" && a.preset === b.preset));
  return (
    <div className="tf" ref={ref}>
      <button className={`btn xs ${active ? "tf-on" : "ghost"}`} onClick={() => setOpen(!open)} aria-expanded={open} title="Choose which time range this board shows (only in this browser)">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
        <span>{rangeLabel(range)}</span>
      </button>
      {open && (
        <div className={`tf-pop tf-align-${align}`} role="dialog" aria-label="Time range">
          <div className="tf-h">Show items from</div>
          {presets.map(([r, label]) => (
            <button key={label} className={`tf-item ${same(r, range) ? "on" : ""}`} onClick={() => pick(r)}>{label}</button>
          ))}
          <div className="tf-sep" />
          <div className="tf-h">From a date and time</div>
          <div className="tf-custom">
            <input type="datetime-local" className="field" value={custom} max={toLocalInput(Date.now())} onChange={(e) => setCustom(e.target.value)} />
            <button className="btn xs primary" onClick={() => custom && pick({ kind: "since", at: new Date(custom).getTime() })}>Apply</button>
          </div>
          <div className="tf-sep" />
          <button className="tf-item tf-clear" onClick={() => (clear(board), setOpen(false))}>Clear: only show new from now</button>
          <div className="tf-note">Only changes what you see in this browser. Nothing is deleted.</div>
        </div>
      )}
    </div>
  );
}

/** Shown when the chosen range hides everything. */
export function EmptyRange({ board, what }: { board: Board; what: string }) {
  const range = useCleared((x) => x.ranges[board]);
  const restore = useCleared((x) => x.restore);
  return (
    <div className="empty board-empty" style={{ padding: 28 }}>
      <div>No {what} {range.kind === "since" ? `since ${rangeLabel(range).replace(/^Since /, "")}` : `in ${rangeLabel(range).toLowerCase()}`} yet. New ones will appear here.</div>
      <button className="btn xs" onClick={() => restore(board)}>Show all</button>
    </div>
  );
}
