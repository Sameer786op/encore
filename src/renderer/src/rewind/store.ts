import { create } from "zustand";
import type { Rewind } from "@shared/types";
import { friendlyError } from "@/lib/errors";
import { toast } from "@/ui/toast";

// Rewind: a month of your listening, told as a story over the whole window.

interface RewindStore {
  /** the month being shown, while the story is open */
  open: { year: number; month: number } | null;
  data: Rewind | null;
  show(year: number, month: number): void;
  close(): void;
}

let asked = 0;

export const useRewind = create<RewindStore>((set, get) => ({
  open: null,
  data: null,

  show(year, month) {
    const ask = ++asked;
    set({ open: { year, month }, data: null });
    window.encore.history.rewind(year, month).then(
      (data) => ask === asked && get().open && set({ data }),
      (err) => {
        if (ask !== asked) return;
        set({ open: null });
        toast(friendlyError(err, "Couldn't put your Rewind together"), { kind: "error" });
      },
    );
  },

  close() {
    asked++;
    set({ open: null, data: null });
  },
}));

/** the month's name, like November */
export const monthName = (year: number, month: number, style: "long" | "short" = "long") => new Date(year, month - 1, 1).toLocaleString(undefined, { month: style });

/** true for the month we're in, which is still going */
export const isThisMonth = (year: number, month: number) => {
  const now = new Date();
  return now.getFullYear() === year && now.getMonth() + 1 === month;
};
