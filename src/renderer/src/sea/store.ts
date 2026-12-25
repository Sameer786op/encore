import { create } from "zustand";
import { useSettings } from "@/settings/store";
import type { Spot, World } from "./world";

// Where you are on the sea: which shelf is up and which cover is in front, and the places pages keep for the
// playing song's cover.

interface SeaStore {
  /** false where there's no graphics card to draw it */
  on: boolean;
  shelf: string;
  /** the cover in front, on each shelf you've been to */
  front: Record<string, number>;
  /** the cover under the pointer, -1 for none */
  hover: number;
  /** when you last moved along the shelf yourself */
  movedAt: number;
  spots: { token: number; spot: Spot }[];
}

export const useSea = create<SeaStore>(() => ({ on: true, shelf: "", front: {}, hover: -1, movedAt: -1e9, spots: [] }));

/** whether the sea is there: this computer can draw it, and it isn't switched off */
export function useAtSea(): boolean {
  const works = useSea((s) => s.on);
  return useSettings((s) => s.sea !== "off") && works;
}

/** the drawing itself, while there is one */
export const sea: { world: World | null } = { world: null };

/** goes to a shelf, at the cover you left it on ("" is the first one); what's playing always has that song in front */
export function toShelf(shelf: string): void {
  useSea.setState((s) => {
    const front = { ...s.front };
    if (!shelf || shelf === "playing") delete front.playing;
    return { shelf, front, hover: -1 };
  });
}

/** brings a cover to the front; `byHand` when you did it, so the shelf doesn't walk off by itself for a while */
export function toFront(shelf: string, index: number, byHand = true): void {
  // what was under the pointer has moved on with the shelf
  if (sea.world) sea.world.hover = -1;
  useSea.setState((s) => ({ hover: -1, front: { ...s.front, [shelf]: index }, ...(byHand ? { movedAt: performance.now() } : {}) }));
}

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
