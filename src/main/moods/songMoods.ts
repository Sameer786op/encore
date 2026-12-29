import type { DatabaseSync } from "node:sqlite";
import type { Track } from "@shared/types";
import type { MoodId } from "@shared/moods";
import { moodsOfSong, type MoodSigns } from "@shared/moodOf";
import type { WordCounts } from "@shared/moodWords";

// What each song's mood is worked out from (shared/moodOf.ts): YouTube Music's tags for it and a count of its telling
// words. Asked for once and kept, a few at a time, so a big library never floods anyone with questions.

export interface MoodSources {
  /** YouTube Music's tags for a song; throws when it couldn't be asked */
  tags(track: Track): Promise<string[]>;
  /** how many telling words it has; null when its words aren't known */
  words(track: Track): Promise<WordCounts | null>;
}

/** a song's mood doesn't change; the tags do get better now and then */
const KEEP_DAYS = 180;
/** its words weren't known: someone may have written them down since */
const WORDS_AGAIN_DAYS = 30;
const AT_ONCE = 3;
/** this many failures in a row and it stops asking for a while */
const FAILURES = 4;
const REST_MS = 10 * 60_000;
/** between songs of the library, which are looked at in the background */
const LEARN_GAP_MS = 700;

const DAY_MS = 86_400_000;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class SongMoods {
  private asking = new Map<string, Promise<MoodSigns | null>>();
  private waiting: (() => void)[] = [];
  private running = 0;
  private failures = 0;
  private restUntil = 0;
  private disposed = false;

  constructor(
    private readonly db: DatabaseSync,
    private readonly sources: MoodSources,
    private readonly gapMs = LEARN_GAP_MS,
  ) {}

  /** what's known of a song, without asking anyone */
  known(track: Track): MoodSigns | null {
    return this.stored(track.id)?.signs ?? null;
  }

  private stored(id: string): { signs: MoodSigns; fresh: boolean } | null {
    const row = this.db.prepare("SELECT tags, words, checked_at FROM song_moods WHERE track_id = ?").get(id) as { tags: string; words: string | null; checked_at: string } | undefined;
    if (!row) return null;
    const words = row.words ? (JSON.parse(row.words) as WordCounts) : null;
    const days = (Date.now() - Date.parse(row.checked_at)) / DAY_MS;
    return { signs: { tags: JSON.parse(row.tags) as string[], words }, fresh: days < (words ? KEEP_DAYS : WORDS_AGAIN_DAYS) };
  }

  /** what a song's mood is worked out from, asked for if it isn't known; null when it can't be found out now */
  signs(track: Track): Promise<MoodSigns | null> {
    const kept = this.stored(track.id);
    if (kept?.fresh) return Promise.resolve(kept.signs);
    let pending = this.asking.get(track.id);
    if (!pending) {
      pending = this.ask(track)
        .then((found) => found ?? kept?.signs ?? null)
        .finally(() => this.asking.delete(track.id));
      this.asking.set(track.id, pending);
    }
    return pending;
  }

  private async ask(track: Track): Promise<MoodSigns | null> {
    if (this.running >= AT_ONCE) await new Promise<void>((go) => this.waiting.push(go));
    this.running++;
    try {
      if (this.disposed || Date.now() < this.restUntil) return null;
      const [tags, words] = await Promise.all([this.sources.tags(track), this.sources.words(track).catch(() => null)]);
      this.failures = 0;
      if (this.disposed) return null;
      this.db
        .prepare(
          `INSERT INTO song_moods (track_id, tags, words, checked_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(track_id) DO UPDATE SET tags = excluded.tags, words = excluded.words, checked_at = excluded.checked_at`,
        )
        .run(track.id, JSON.stringify(tags), words ? JSON.stringify(words) : null, new Date().toISOString());
      return { tags, words };
    } catch {
      if (++this.failures >= FAILURES) {
        this.failures = 0;
        this.restUntil = Date.now() + REST_MS;
      }
      return null;
    } finally {
      this.running--;
      this.waiting.shift()?.();
    }
  }

  /** the moods of a song whose signs are known, strongest first */
  moods(track: Track): MoodId[] {
    const signs = this.known(track);
    return signs ? moodsOfSong(signs) : [];
  }

  /** find out about songs in the background, one after another; stops when YouTube Music doesn't answer */
  async learn(tracks: Track[], onStep: () => void): Promise<void> {
    for (const track of tracks) {
      if (this.disposed || Date.now() < this.restUntil) return;
      if (this.stored(track.id)?.fresh) continue;
      if (await this.signs(track)) onStep();
      await sleep(this.gapMs);
    }
  }

  dispose(): void {
    this.disposed = true;
  }
}
