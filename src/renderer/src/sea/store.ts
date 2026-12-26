import { create } from "zustand";
import type { Track } from "@shared/types";
import { useSettings } from "@/settings/store";
import type { Spot, World } from "./world";

// Whether the lake can be seen, and the places kept on it for the playing song's cover.

interface SeaStore {
  /** false where there's no graphics card to draw it */
  on: boolean;
  /** Home's rows have slid up over it */
  under: boolean;
  /** they've begun to: YouTube's player, which may have nothing on top of it, goes to the corner */
  touched: boolean;
  /** a song that stands there while nothing plays, to start with */
  offer: Track | null;
  spots: { token: number; spot: Spot }[];
}

export const useSea = create<SeaStore>(() => ({ on: true, under: false, touched: false, offer: null, spots: [] }));

/** whether the lake is there: this computer can draw it, and it isn't switched off */
export function useAtSea(): boolean {
  const works = useSea((s) => s.on);
  return useSettings((s) => s.sea !== "off") && works;
}

/** the drawing itself, while there is one */
export const sea: { world: World | null } = { world: null };

/** how much of a window this tall shows the lake at the top of Home; the first row and its names fit under it */
export const heroHeight = (height: number) => Math.round(Math.min(590, Math.max(334, height * 0.496)));

let next = 1;
/** a place for the playing cover; the newest one asked for wins. Returns how to move it and how to give it back */
export function keepSpot(spot: Spot): { move(spot: Spot): void; free(): void } {
  const token = next++;
  useSea.setState((s) => ({ spots: [...s.spots, { token, spot }] }));
  return {
    move: (to) => useSea.setState((s) => ({ spots: s.spots.map((p) => (p.token === token ? { token, spot: to } : p)) })),
    free: () => useSea.setState((s) => ({ spots: s.spots.filter((p) => p.token !== token) })),
  };
}
