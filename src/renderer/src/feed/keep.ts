import type { DailyMix, Track } from "@shared/types";
import { useLibrary } from "@/library/store";

/** saves a playlist made for you among your own; with the day in its name when you have one called that already */
export function keepPlaylist(name: string, tracks: Track[]): void {
  const taken = useLibrary.getState().snapshot.playlists.some((p) => p.name === name);
  const day = new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" });
  void useLibrary.getState().createPlaylist(taken ? `${name} (${day})` : name, tracks);
}

export const keepMix = (mix: DailyMix) => keepPlaylist(mix.title, mix.tracks);
