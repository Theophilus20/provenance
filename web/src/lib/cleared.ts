/**
 * Time filter for the live boards (missions, verdicts, discoveries, track record history).
 *
 * Personal by design: the chosen range is stored in this browser only. Nothing is deleted on the
 * server, so other people's boards, the track record and the audit log are untouched.
 * "Clear" is simply the range "since now"; presets such as "last 24 hours" keep rolling.
 */
import { create } from "zustand";

export type Board = "missions" | "verdicts" | "discoveries" | "record";
export type Range = { kind: "all" } | { kind: "preset"; preset: "1h" | "today" | "24h" | "7d" } | { kind: "since"; at: number };
const KEY = "pv-ranges";
const BOARDS: Board[] = ["missions", "verdicts", "discoveries", "record"];

export function sinceOf(r: Range): number {
  if (r.kind === "all") return 0;
  if (r.kind === "since") return r.at;
  const now = Date.now();
  if (r.preset === "1h") return now - 3.6e6;
  if (r.preset === "24h") return now - 24 * 3.6e6;
  if (r.preset === "7d") return now - 7 * 24 * 3.6e6;
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

const load = (): Record<Board, Range> => {
  const base = Object.fromEntries(BOARDS.map((b) => [b, { kind: "all" } as Range])) as Record<Board, Range>;
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "{}");
    // older versions stored a single "cleared at" timestamp per board
    const legacy = JSON.parse(localStorage.getItem("pv-cleared") || "{}");
    for (const b of BOARDS) {
      if (saved[b]) base[b] = saved[b];
      else if (legacy[b]) base[b] = { kind: "since", at: legacy[b] };
    }
  } catch {}
  return base;
};
const atOf = (ranges: Record<Board, Range>) => Object.fromEntries(BOARDS.map((b) => [b, sinceOf(ranges[b])])) as Record<Board, number>;

interface S {
  ranges: Record<Board, Range>;
  /** the start of each board's window, kept fresh for rolling presets */
  at: Record<Board, number>;
  setRange: (b: Board, r: Range) => void;
  clear: (b: Board) => void;
  restore: (b: Board) => void;
}

const initial = load();
export const useCleared = create<S>((set, get) => ({
  ranges: initial,
  at: atOf(initial),
  setRange: (b, r) => {
    const ranges = { ...get().ranges, [b]: r };
    localStorage.setItem(KEY, JSON.stringify(ranges));
    set({ ranges, at: atOf(ranges) });
  },
  clear: (b) => get().setRange(b, { kind: "since", at: Date.now() }),
  restore: (b) => get().setRange(b, { kind: "all" }),
}));

// rolling presets ("last hour") move with the clock
setInterval(() => useCleared.setState((s) => ({ at: atOf(s.ranges) })), 30_000);

export function rangeLabel(r: Range): string {
  if (r.kind === "all") return "All time";
  if (r.kind === "preset") return r.preset === "1h" ? "Last hour" : r.preset === "today" ? "Today" : r.preset === "24h" ? "Last 24 hours" : "Last 7 days";
  const d = new Date(r.at);
  const today = new Date().toDateString() === d.toDateString();
  return `Since ${today ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : d.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`;
}
