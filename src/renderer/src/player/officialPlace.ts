// Where YouTube's own player stands in the window (components/OfficialTile.tsx).

/** YouTube's smallest is 200 pixels each way, and this is a screen that tall */
const SMALLEST = { width: 356, height: 201 };
export const GAP = 20;
/** what a wide dialog needs beside it */
const DIALOG = 800;

/** how much of the window's right side YouTube's player has to itself: menus and panels that open there keep left of it */
export const roomForTile = (): number => parseFloat(document.documentElement.style.getPropertyValue("--tile-right")) || 0;

export interface Place {
  x: number;
  y: number;
  width: number;
  height: number;
  /** it stands in the place kept for the playing cover, and not in the corner */
  kept: boolean;
}

/** where it stands: exactly in the place kept for it, or small in the corner above the player. A place kept for a cover,
 *  which is square, isn't one for a screen */
export function tilePlace(view: { width: number; height: number; dock: number }, spot: { x: number; y: number; width: number; height: number } | null, queue: number): Place {
  if (spot && spot.width > spot.height * 1.2 && spot.width >= SMALLEST.width - 1 && spot.height >= SMALLEST.height - 1) return { x: Math.round(spot.x), y: Math.round(spot.y), width: Math.round(spot.width), height: Math.round(spot.height), kept: true };
  return { x: view.width - SMALLEST.width - GAP - queue, y: view.height - view.dock - SMALLEST.height - GAP, ...SMALLEST, kept: false };
}

/** whether a dialog fits beside it, on the side it leaves free */
export const dialogFits = (view: { width: number }, place: Place): boolean => (place.kept ? view.width - place.x - place.width : place.x) >= DIALOG;
