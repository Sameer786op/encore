import type { Route } from "./store";

// The places along the top, and which of them a page belongs to.

export type PlaceName = "home" | "search" | "library" | "history" | "settings";

const PLACES = new Set<Route["name"]>(["home", "search", "library", "history", "settings"]);
/** what's yours is in the Library: your music, your numbers, your files and bringing music in */
const YOURS = new Set<Route["name"]>(["liked", "playlist", "moments", "local", "listening", "moods", "mood-songs", "import", "import-job"]);

/** the places are where you start from; anything further in has a way back */
export const isPlace = (name: Route["name"]): name is PlaceName => PLACES.has(name);

/** the place a page belongs to; an album, an artist or a mix belongs to wherever you opened it from */
export function placeOf(stack: Route[], index: number): PlaceName {
  for (let i = index; i >= 0; i--) {
    const { name } = stack[i];
    if (isPlace(name)) return name;
    if (YOURS.has(name)) return "library";
  }
  return "home";
}
