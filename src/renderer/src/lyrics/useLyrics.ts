import { useEffect, useReducer } from "react";
import type { LyricLine, Lyrics, Track } from "@shared/types";

// A song's lyrics, shared by every view that shows them. The times you tap in with Fix timing are kept by
// the main process and win over any timing found; every view showing the song picks them up at once.

const cache = new Map<string, Lyrics | null>();
const OFFSETS_KEY = "encore.lyricsOffsets";
const listeners = new Set<() => void>();

export type LyricsState = { status: "loading" } | { status: "ready"; lyrics: Lyrics | null } | { status: "error" };

function keep(trackId: string, lyrics: Lyrics | null): void {
  cache.set(trackId, lyrics);
  listeners.forEach((l) => l());
}

export function useLyrics(track: Track | null): LyricsState {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [failed, setFailed] = useReducer((_: string | null, id: string | null) => id, null);

  useEffect(() => {
    listeners.add(rerender);
    return () => {
      listeners.delete(rerender);
    };
  }, []);

  useEffect(() => {
    if (!track || cache.has(track.id)) return;
    let alive = true;
    window.encore.lyrics.get(track).then(
      (lyrics) => keep(track.id, lyrics),
      () => alive && setFailed(track.id),
    );
    return () => {
      alive = false;
    };
  }, [track?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!track) return { status: "ready", lyrics: null };
  if (cache.has(track.id)) return { status: "ready", lyrics: cache.get(track.id)! };
  return failed === track.id ? { status: "error" } : { status: "loading" };
}

/** keep the times you tapped in for a song's lines */
export async function saveMyTiming(track: Track, lines: LyricLine[]): Promise<void> {
  keep(track.id, await window.encore.lyrics.saveMyTiming(track, lines));
}

/** go back to the times that were found */
export async function clearMyTiming(track: Track): Promise<void> {
  keep(track.id, await window.encore.lyrics.clearMyTiming(track));
}

function readOffsets(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(OFFSETS_KEY) ?? "{}") as Record<string, number>;
  } catch {
    return {};
  }
}

/** per-song timing nudge in seconds; positive shows lines later */
export function useLyricsOffset(trackId: string | undefined): [number, (value: number) => void] {
  const [offset, setOffset] = useReducer((_: number, v: number) => v, trackId ? (readOffsets()[trackId] ?? 0) : 0);
  useEffect(() => setOffset(trackId ? (readOffsets()[trackId] ?? 0) : 0), [trackId]);
  const update = (value: number) => {
    if (!trackId) return;
    const rounded = Math.round(value * 10) / 10;
    setOffset(rounded);
    const all = readOffsets();
    if (rounded === 0) delete all[trackId];
    else all[trackId] = rounded;
    try {
      localStorage.setItem(OFFSETS_KEY, JSON.stringify(all));
    } catch {
      // the nudge just won't be remembered
    }
  };
  return [offset, update];
}
