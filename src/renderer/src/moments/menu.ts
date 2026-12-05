import { Play, Trash2 } from "lucide-react";
import type { SongMoment, Track } from "@shared/types";
import { useLibrary } from "@/library/store";
import { usePlayer } from "@/player/store";
import { formatTime } from "@/lib/format";
import type { MenuEntry } from "@/ui/menu";

/** what a song's menu offers for its moment, when it has one */
export function momentEntries(track: Track, moment: SongMoment | undefined): MenuEntry[] {
  if (!moment) return [];
  return [
    { label: `Play its moment (${formatTime(moment.start)})`, icon: Play, onSelect: () => usePlayer.getState().playMoment(moment) },
    { label: "Remove the moment", icon: Trash2, onSelect: () => void useLibrary.getState().removeMoment(track) },
  ];
}
