import { create } from "zustand";
import { MOMENT_MAX_S, MOMENT_MIN_S, type Track } from "@shared/types";
import { momentBetween } from "./range";
import { useLibrary } from "@/library/store";
import { currentItem } from "@/player/queue";
import { getPlaybackTime, usePlayer } from "@/player/store";
import { formatTime } from "@/lib/format";
import { toast } from "@/ui/toast";

// Song Moments: the best part of a song, marked while it plays. The first press says where it starts
// and the second where it ends; it ends by itself after a minute, or when the song does.

export interface Marking {
  /** the queue item being marked, so the same song played again later isn't mixed up with it */
  uid: string;
  track: Track;
  start: number;
}

interface MomentsStore {
  marking: Marking | null;
  /** start marking here, or end the moment being marked here and save it */
  toggleMark(): void;
  cancelMark(): void;
}

export const useMoments = create<MomentsStore>((set, get) => ({
  marking: null,

  toggleMark() {
    const marking = get().marking;
    if (marking) return finish(marking, getPlaybackTime());
    const player = usePlayer.getState();
    const item = currentItem(player.queue);
    if (!item || player.duration <= 0) return;
    const start = Math.max(0, getPlaybackTime());
    lastAt = start;
    set({ marking: { uid: item.uid, track: item.track, start } });
    toast(`Marking a moment from ${formatTime(start)}. Press again where it ends.`, { durationMs: 3500 });
  },

  cancelMark() {
    if (get().marking) toast("Stopped marking the moment");
    set({ marking: null });
  },
}));

/** where the song being marked was last heard, so a moment can end where it did */
let lastAt = 0;

function finish(marking: Marking, at: number): void {
  useMoments.setState({ marking: null });
  const duration = marking.track.durationMs > 0 ? marking.track.durationMs / 1000 : usePlayer.getState().duration;
  const { start, end } = momentBetween(marking.start, at, duration);
  void useLibrary.getState().setMoment(marking.track, start, end);
}

// the moment ends by itself a minute in, or where the song stopped when it changes
usePlayer.subscribe((s) => {
  const marking = useMoments.getState().marking;
  if (!marking) return;
  const item = currentItem(s.queue);
  if (item?.uid !== marking.uid) {
    if (lastAt - marking.start >= MOMENT_MIN_S) finish(marking, lastAt);
    else {
      useMoments.setState({ marking: null });
      toast("The song changed before the moment ended, so it wasn't saved");
    }
    return;
  }
  lastAt = s.position;
  if (s.position - marking.start >= MOMENT_MAX_S) finish(marking, marking.start + MOMENT_MAX_S);
});
