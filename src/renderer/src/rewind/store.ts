import { create } from "zustand";
import type { HighlightSummary, Rewind } from "@shared/types";
import { friendlyError } from "@/lib/errors";
import { toast } from "@/ui/toast";
import { useView } from "@/ui/view";

// Highlights: a month of your listening, made on the 1st of the next month, and the whole year, your
// Wrap, made on 31 December. Each is told as a story over the whole window. The main process makes and
// keeps them; this holds the list and the one being shown.

interface RewindStore {
  /** every month's highlights and year's Wrap made so far, newest first */
  list: HighlightSummary[];
  /** the one being shown, while the story is open */
  open: { period: string; year: number; month: number } | null;
  data: Rewind | null;
  show(period: string): void;
  close(): void;
  /** put one away from Home without opening it */
  putAway(period: string): void;
}

let asked = 0;

/** "2026-11" -> 2026, 11; "2026" -> 2026, 0 */
export function readPeriod(period: string): { year: number; month: number } {
  const [year, month] = period.split("-").map(Number);
  return { year, month: month || 0 };
}

export const useRewind = create<RewindStore>((set, get) => ({
  list: [],
  open: null,
  data: null,

  show(period) {
    const ask = ++asked;
    set({ open: { period, ...readPeriod(period) }, data: null });
    window.encore.highlights.open(period).then(
      (data) => ask === asked && get().open && set({ data }),
      (err) => {
        if (ask !== asked) return;
        set({ open: null });
        toast(friendlyError(err, "Couldn't open these highlights"), { kind: "error" });
      },
    );
  },

  close() {
    asked++;
    set({ open: null, data: null });
  },

  putAway(period) {
    set((s) => ({ list: s.list.map((h) => (h.period === period ? { ...h, seen: true } : h)) }));
    void window.encore.highlights.seen(period).catch(() => undefined);
  },
}));

/** keep the list current, and open a story when its notification is clicked */
export function connectHighlights(): () => void {
  void window.encore.highlights.list().then(
    (list) => useRewind.setState({ list }),
    () => undefined,
  );
  const stopChange = window.encore.highlights.onChange((list) => useRewind.setState({ list }));
  const stopShow = window.encore.highlights.onShow((period) => {
    useView.getState().closeFullscreen();
    useRewind.getState().show(period);
  });
  return () => {
    stopChange();
    stopShow();
  };
}

/** the month's name, like November */
export const monthName = (year: number, month: number, style: "long" | "short" = "long") => new Date(year, month - 1, 1).toLocaleString(undefined, { month: style });

/** what a story is called: November, or 2026 */
export const periodName = (year: number, month: number) => (month ? monthName(year, month) : String(year));

/** true while that year is still going (a Wrap made on 31 December keeps counting until midnight) */
export const isThisYear = (year: number) => new Date().getFullYear() === year;

/** true for the month we're in, which is still going */
export const isThisMonth = (year: number, month: number) => {
  const now = new Date();
  return now.getFullYear() === year && now.getMonth() + 1 === month;
};
