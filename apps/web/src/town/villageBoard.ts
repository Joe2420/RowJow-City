import { useEffect } from "react";
import { create } from "zustand";
import { api, type VillageBoard } from "../api";

/**
 * The Trading village's live board, shared by the 3D town (house lights,
 * the work flowing between houses, label lines) and the trading screen.
 */
export const useVillageBoard = create<{ board: VillageBoard | null; set: (b: VillageBoard | null) => void }>((set) => ({
  board: null,
  set: (board) => set({ board }),
}));

/** Polls the board once a minute while a Trading village is on screen. */
export function useVillagePolling(enabled: boolean) {
  const set = useVillageBoard((s) => s.set);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const load = () => api.village().then((b) => { if (live) set(b && Array.isArray(b.houses) && Array.isArray(b.flow) ? b : null); }, () => undefined);
    void load();
    const t = setInterval(load, 60_000);
    return () => { live = false; clearInterval(t); };
  }, [enabled, set]);
}

/** Board houses by department name. The paper desk belongs to the village hall (Trading OS). */
export function boardHouse(board: VillageBoard | null, departmentName: string | undefined) {
  if (!board?.houses || !departmentName) return undefined;
  return board.houses.find((h) => h.name.toLowerCase() === departmentName.toLowerCase());
}

export const STATUS_COLOR = { working: "#3ddc97", attention: "#ffd23f", idle: "#5a6178" } as const;
