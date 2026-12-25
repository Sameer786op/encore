// Where YouTube's own player stands in the window (components/OfficialTile.tsx).

/** YouTube's smallest is 200 pixels each way */
const SMALLEST = 356;
export const STRIP = 44;
export const GAP = 20;
/** wider than the cover it stands over, by this much; up to the second when it's that or not fitting there */
const MORE = 44;
const MOST = 72;
/** narrower than this, a wide dialog has no room beside it */
export const ROOMY = 1240;

export interface Place {
  x: number;
  y: number;
  width: number;
  side: "left" | "right";
}

/** where it stands: over the spot kept for the playing cover, or in a corner above the player */
export function tilePlace(view: { width: number; height: number; dock: number }, spot: { x: number; y: number; width: number; height: number } | null, queue: number, fullscreen: boolean): Place {
  const tall = (width: number) => Math.round((width * 9) / 16) + STRIP;
  if (spot && spot.width + MOST >= SMALLEST) {
    const width = Math.max(SMALLEST, Math.min(560, Math.round(spot.width + MORE)));
    return { x: Math.max(10, Math.round(spot.x + (spot.width - width) / 2)), y: Math.max(64, Math.round(spot.y + (spot.height - tall(width)) / 2)), width, side: "left" };
  }
  const width = view.width >= ROOMY ? 480 : SMALLEST;
  const y = view.height - view.dock - tall(width) - 10;
  return fullscreen ? { x: GAP, y, width, side: "left" } : { x: view.width - width - GAP - queue, y, width, side: "right" };
}
