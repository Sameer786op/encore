import type { DatabaseSync } from "node:sqlite";
import type { LibraryMoods, Track } from "@shared/types";
import { isLive } from "@shared/types";
import { MOODS, type MoodId } from "@shared/moods";
import type { Library } from "../library/library";
import { songKey } from "../matching/text";
import type { SongMoods } from "./songMoods";

// Your songs grouped by their mood: the ones you like, the ones in your playlists, and the ones you've played more than
// once. New ones are looked at a few seconds after they come in.

const START_MS = 25_000;
const AGAIN_MS = 6_000;
const EMIT_MS = 1_500;

export class LibraryMoodsService {
  private listeners = new Set<(moods: LibraryMoods) => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private emitTimer: ReturnType<typeof setTimeout> | undefined;
  private learning = false;
  private again = false;
  private disposed = false;

  constructor(
    private readonly db: DatabaseSync,
    private readonly library: Library,
    private readonly moods: SongMoods,
  ) {
    library.onChange(() => this.lookSoon(AGAIN_MS));
  }

  onChange(listener: (moods: LibraryMoods) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  start(): void {
    this.lookSoon(START_MS);
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.timer);
    clearTimeout(this.emitTimer);
  }

  /** yours, newest first, each song once */
  private songs(): Track[] {
    const { liked, playlists } = this.library.snapshot();
    const played = this.db
      .prepare("SELECT t.data AS data FROM plays p JOIN tracks t ON t.id = p.track_id GROUP BY p.track_id HAVING count(*) > 1 ORDER BY max(p.played_at) DESC")
      .all() as unknown as { data: string }[];
    const all = [...liked.map((l) => l.track), ...playlists.flatMap((p) => p.items.map((i) => i.track)), ...played.map((r) => JSON.parse(r.data) as Track)];
    const seen = new Set<string>();
    return all.filter((t) => {
      const key = songKey(t.artists[0]?.name ?? "", t.title);
      if (isLive(t) || seen.has(t.id) || seen.has(key)) return false;
      seen.add(t.id);
      seen.add(key);
      return true;
    });
  }

  get(): LibraryMoods {
    const songs = this.songs();
    const groups = new Map<MoodId, Track[]>();
    let known = 0;
    for (const track of songs) {
      if (!this.moods.known(track)) continue;
      known++;
      for (const mood of this.moods.moods(track)) groups.set(mood, [...(groups.get(mood) ?? []), track]);
    }
    return {
      groups: MOODS.flatMap((mood) => (groups.has(mood.id) ? [{ mood: mood.id, tracks: groups.get(mood.id)! }] : [])).sort((a, b) => b.tracks.length - a.tracks.length),
      known,
      total: songs.length,
    };
  }

  private lookSoon(ms: number): void {
    if (this.disposed) return;
    if (this.learning) {
      this.again = true;
      return;
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.look(), ms);
  }

  private async look(): Promise<void> {
    this.learning = true;
    this.emit();
    await this.moods.learn(this.songs(), () => this.emitSoon());
    this.learning = false;
    this.emit();
    if (this.again) {
      this.again = false;
      this.lookSoon(AGAIN_MS);
    }
  }

  private emitSoon(): void {
    this.emitTimer ??= setTimeout(() => {
      this.emitTimer = undefined;
      this.emit();
    }, EMIT_MS);
  }

  private emit(): void {
    if (this.disposed || this.listeners.size === 0) return;
    const moods = this.get();
    for (const listener of this.listeners) listener(moods);
  }
}
