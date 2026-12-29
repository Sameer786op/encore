import { create } from "zustand";
import type { LibraryMoods } from "@shared/types";

/** your songs by mood, from the main process; null until it has answered */
export const useLibraryMoods = create<{ moods: LibraryMoods | null; init(): void }>((set) => {
  let started = false;
  return {
    moods: null,
    init() {
      if (started) return;
      started = true;
      window.encore.feed.onLibraryMoods((moods) => set({ moods }));
      void window.encore.feed.libraryMoods().then((moods) => set((s) => ({ moods: s.moods ?? moods })));
    },
  };
});
