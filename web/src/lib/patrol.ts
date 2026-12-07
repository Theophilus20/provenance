import { create } from "zustand";
import { api } from "./store";

/** This browser's own autonomous patrol. Every visitor can run one; it is not shared. */
export interface PatrolState {
  on: boolean;
  rules: { minLiquidityUsd?: number; minVolume24hUsd?: number; maxAgeHours?: number };
  intervalSec: number;
  nextScan: number;
  lastRun: number;
  intervals: number[];
}

interface Store {
  p: PatrolState | null;
  load: () => Promise<void>;
  update: (body: { on?: boolean; rules?: PatrolState["rules"]; intervalSec?: number }) => Promise<PatrolState>;
}

export const usePatrol = create<Store>((set) => ({
  p: null,
  load: async () => {
    const p = await api<PatrolState>("/api/patrol").catch(() => null);
    if (p) set({ p });
  },
  update: async (body) => {
    const p = await api<PatrolState>("/api/patrol", { method: "POST", body: JSON.stringify(body) });
    set({ p });
    return p;
  },
}));

export const intervalLabel = (sec: number) => (sec >= 3600 ? `${sec / 3600} h` : `${Math.round(sec / 60)} min`);
