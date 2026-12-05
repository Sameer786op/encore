import { MOMENT_MAX_S, MOMENT_MIN_S } from "@shared/types";

/** the part between the two presses, in seconds: at least 5 and at most 60 long, inside the song */
export function momentBetween(a: number, b: number, duration: number): { start: number; end: number } {
  let start = Math.max(0, Math.min(a, b));
  let end = Math.min(Math.max(a, b), start + MOMENT_MAX_S);
  if (end - start < MOMENT_MIN_S) end = start + MOMENT_MIN_S;
  if (duration > 0 && end > duration) {
    end = duration;
    start = Math.max(0, Math.min(start, end - MOMENT_MIN_S));
  }
  return { start: Math.round(start * 10) / 10, end: Math.round(end * 10) / 10 };
}
