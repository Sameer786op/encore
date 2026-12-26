// How often a song is heard to the end, from your own plays of it (window.encore.history.playsOf).

/** heard to the end, near enough: 85% of the song, or all but its last 20 seconds */
export function heardToEnd(playedMs: number, durationMs: number): boolean {
  return durationMs > 0 && playedMs >= Math.min(durationMs * 0.85, durationMs - 20_000);
}

export interface FinishRate {
  plays: number;
  finished: number;
  /** 0 to 1 */
  rate: number;
}

/** how often you've heard a song to the end; null if you've never played it */
export function finishRate(playsMs: number[], durationMs: number): FinishRate | null {
  if (playsMs.length === 0 || durationMs <= 0) return null;
  const finished = playsMs.filter((ms) => heardToEnd(ms, durationMs)).length;
  return { plays: playsMs.length, finished, rate: finished / playsMs.length };
}

