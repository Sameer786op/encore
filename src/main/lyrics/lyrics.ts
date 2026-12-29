import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { parseFile } from "music-metadata";
import { countWords, type WordCounts } from "@shared/moodWords";
import type { LyricLine, Lyrics, Track } from "@shared/types";
import { cleanArtistName, coreTitle, fold, similarity, stripFeatures } from "../matching/text";
import { INTERLUDE, isInstrumental, parseLrc } from "./lrc";

// Lyrics with times, best source first:
//  1. local files: a .lrc file next to the song, then lyrics inside its tags
//  2. YouTube Music's own lyrics, timed for this very recording (as YouTube Music on iPhone gets them)
//  3. LRCLIB, a free, open lyrics library with time-synced lines
//  4. a slowed or sped-up edit: the original song's timed lines, every time stretched by the edit's
//     length over the original's (these edits play the whole song faster or slower)
//  5. the words alone, from any of those (they scroll along with the song)
// Times you tap in with Fix timing are kept per song (lyrics_timing) and win over everything found.
// Results, including "nothing found", are cached in the database.
//
// Timing words-only lyrics from where the singing is was tried and measured (December 2026) on the
// user's songs that have exact times: a voice detector working from the mix alone (the middle against
// the sides, the voice band's level, tone and change) told singing from not barely better than chance
// (ROC AUC about 0.6; on phonk everything sits in the middle), and lines landed 4.7 s off on average.
// So it isn't used: lyrics that are seconds out are worse than words that simply scroll.

const FOUND_DAYS = 60;
const NOT_FOUND_DAYS = 3;
/** the generation of sources above; words-only and missing results found by an older one are looked up again */
const SOURCES = 2;
const LRCLIB = "https://lrclib.net/api";
const USER_AGENT = "VyseMusic/0.12 (free desktop music player)";

interface LrclibRecord {
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

/** a song found on YouTube Music as the original of an edit */
export interface OriginalSong {
  videoId: string;
  title: string;
  artist: string;
  durationMs: number;
}

export interface LyricsSources {
  /** YouTube Music's lyrics for a video: timed when it has the times, or null */
  youtubeLyrics(videoId: string): Promise<Lyrics | null>;
  /** the original recording of a slowed or sped-up edit, searched on YouTube Music */
  originalOf?(title: string, artist: string): Promise<OriginalSong | null>;
  /** where a local track's file lives */
  localPath(id: string): string | null;
}

function fromRecord(record: LrclibRecord): Lyrics | null {
  if (record.instrumental) return { source: "lrclib", synced: [{ time: 0, text: INTERLUDE }], plain: null, instrumental: true };
  const synced = record.syncedLyrics ? parseLrc(record.syncedLyrics) : [];
  if (synced.length > 0) return { source: "lrclib", synced, plain: record.plainLyrics ?? null, timing: "exact" };
  if (record.plainLyrics?.trim()) return { source: "lrclib", synced: null, plain: record.plainLyrics.trim() };
  return null;
}

async function lrclib(path: string, params: Record<string, string>): Promise<unknown> {
  const url = `${LRCLIB}/${path}?${new URLSearchParams(params)}`;
  const res = await fetch(url, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(10_000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`LRCLIB answered ${res.status}`);
  return res.json();
}

/** the closest LRCLIB search result: same song, about the same length, synced preferred */
export function pickBest(track: Pick<Track, "title" | "artists" | "durationMs">, records: LrclibRecord[]): LrclibRecord | null {
  const title = coreTitle(track.title);
  const artist = fold(cleanArtistName(track.artists[0]?.name ?? ""));
  let best: { record: LrclibRecord; score: number } | null = null;
  for (const record of records) {
    const titleScore = similarity(title, coreTitle(record.trackName ?? ""));
    const artistScore = artist ? similarity(artist, fold(record.artistName ?? "")) : 0.6;
    if (titleScore < 0.75 || artistScore < 0.5) continue;
    const seconds = track.durationMs / 1000;
    const gap = seconds > 0 && record.duration ? Math.abs(record.duration - seconds) : 0;
    if (gap > 8) continue;
    const score = titleScore + artistScore - gap / 10 + (record.syncedLyrics ? 0.5 : 0);
    if (!best || score > best.score) best = { record, score };
  }
  return best?.record ?? null;
}

// ---- edits: slowed, sped up, nightcore ----

const SLOWED = /\bslowed\b|\bdaycore\b/i;
const SPED_UP = /\bsped[\s-]?up\b|\bspeed[\s-]?up\b|\bnightcore\b/i;
/** words that describe the edit, not the song */
const EDIT_WORDS = /\b(?:ultra|super|extra|very|slowed(?:\s+down)?|sped[\s-]?up|speed[\s-]?up|nightcore|daycore|reverb|bass\s*boosted|tiktok\s+version|best\s+part(?:\s+only)?(?:\s+version)?|version|edit|remix)\b|[+&]/gi;

/** "slowed" or "sped up" when the title says the recording is an edit of another, played slower or faster */
export function editOf(title: string): "slowed" | "sped up" | null {
  if (SLOWED.test(title)) return "slowed";
  if (SPED_UP.test(title)) return "sped up";
  return null;
}

/** the original song's name to look for, from an edit's title: the bit after a dash first ("Artist - Song") */
export function originalTitles(title: string): string[] {
  const plain = stripFeatures(title)
    .replace(/[([{][^)\]}]*[)\]}]/g, " ")
    .replace(EDIT_WORDS, " ")
    .replace(/\s+/g, " ")
    .trim();
  const dash = plain.split(/\s[-–—|]\s/).map((s) => s.trim()).filter((s) => s.length > 1);
  const names = dash.length > 1 ? [dash[dash.length - 1], dash[0]] : [plain];
  return [...new Set(names.filter((n) => fold(n).length > 1))];
}

/** how much longer the edit is than an original of `originalSeconds`, if that fits the kind of edit */
export function editRatio(edit: "slowed" | "sped up", editSeconds: number, originalSeconds: number): number | null {
  if (!(editSeconds > 0) || !(originalSeconds > 0)) return null;
  const ratio = editSeconds / originalSeconds;
  if (edit === "slowed" ? ratio < 1.03 || ratio > 1.75 : ratio > 0.97 || ratio < 0.5) return null;
  return ratio;
}

/** the original's timed lines, each moved to where it falls in the edit */
export function stretch(lines: LyricLine[], ratio: number): LyricLine[] {
  return lines.map((line) => ({ time: Math.round(line.time * ratio * 1000) / 1000, text: line.text }));
}

/** the LRCLIB record most likely to be the original of an edit: timed, not an edit itself, of a fitting length */
export function pickOriginal(name: string, artist: string, edit: "slowed" | "sped up", editSeconds: number, records: LrclibRecord[]): { record: LrclibRecord; ratio: number } | null {
  const wanted = fold(name);
  const who = fold(cleanArtistName(artist));
  let best: { record: LrclibRecord; ratio: number; score: number } | null = null;
  for (const record of records) {
    if (!record.syncedLyrics || editOf(record.trackName ?? "")) continue;
    const titleScore = Math.max(similarity(wanted, coreTitle(record.trackName ?? "")), similarity(wanted, fold(record.trackName ?? "")));
    if (titleScore < 0.85) continue;
    const ratio = editRatio(edit, editSeconds, record.duration ?? 0);
    if (!ratio) continue;
    // an edit is often posted by someone else, so the artist only helps
    const artistScore = who ? similarity(who, fold(record.artistName ?? "")) : 0;
    const score = titleScore + 0.5 * artistScore;
    if (!best || score > best.score) best = { record, ratio, score };
  }
  return best && { record: best.record, ratio: best.ratio };
}

// ---- kept timings ----

const lineWords = (text: string) => fold(text);

/** the words sung, in order, to tell whether kept times still belong to these lyrics */
export function wordsOf(lyrics: Pick<Lyrics, "synced" | "plain">): string {
  const lines = lyrics.synced ? lyrics.synced.map((l) => l.text) : (lyrics.plain ?? "").split(/\r?\n/);
  return lines
    .filter((t) => t.trim() && t !== INTERLUDE)
    .map(lineWords)
    .filter(Boolean)
    .join("|");
}

/** lines worth keeping: in order, with times inside a song's length */
export function cleanLines(value: unknown): LyricLine[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 2000) return null;
  const lines: LyricLine[] = [];
  for (const item of value) {
    const line = item as Partial<LyricLine>;
    if (typeof line?.text !== "string" || typeof line.time !== "number" || !Number.isFinite(line.time) || line.time < 0 || line.time > 6 * 3600) return null;
    lines.push({ time: Math.round(line.time * 1000) / 1000, text: line.text.slice(0, 500) });
  }
  lines.sort((a, b) => a.time - b.time);
  return lines;
}

const INSTRUMENTAL_TITLE = /\binstrumental\b|\btype beat\b|\bbeat only\b/i;

const textOf = (lyrics: Lyrics): string => lyrics.plain ?? lyrics.synced?.map((l) => l.text).join("\n") ?? "";

export class LyricsService {
  private inFlight = new Map<string, Promise<Lyrics | null>>();

  constructor(
    private readonly db: DatabaseSync,
    private readonly sources: LyricsSources,
  ) {}

  private cached(trackId: string): { lyrics: Lyrics | null } | null {
    const row = this.db.prepare("SELECT data, fetched_at, sources FROM lyrics_cache WHERE track_id = ?").get(trackId) as { data: string | null; fetched_at: string; sources: number } | undefined;
    if (!row) return null;
    const ageDays = (Date.now() - Date.parse(row.fetched_at)) / 86_400_000;
    if (ageDays > (row.data ? FOUND_DAYS : NOT_FOUND_DAYS)) return null;
    const lyrics = row.data ? (JSON.parse(row.data) as Lyrics) : null;
    // found before there were more places to look for times: look again
    if (row.sources < SOURCES && !lyrics?.synced) return null;
    return { lyrics };
  }

  private remember(trackId: string, lyrics: Lyrics | null): void {
    this.db
      .prepare(
        `INSERT INTO lyrics_cache (track_id, data, fetched_at, sources) VALUES (?, ?, ?, ?)
         ON CONFLICT(track_id) DO UPDATE SET data = excluded.data, fetched_at = excluded.fetched_at, sources = excluded.sources`,
      )
      .run(trackId, lyrics ? JSON.stringify(lyrics) : null, new Date().toISOString(), SOURCES);
  }

  /** the found lyrics with the times you tapped in on top, while they still fit the words */
  private withTiming(trackId: string, lyrics: Lyrics | null): Lyrics | null {
    if (!lyrics || lyrics.instrumental) return lyrics;
    const row = this.db.prepare("SELECT lines FROM lyrics_timing WHERE track_id = ? AND timing = 'mine'").get(trackId) as { lines: string } | undefined;
    if (!row) return lyrics;
    const lines = JSON.parse(row.lines) as LyricLine[];
    // made for other words (the lyrics found have changed): it no longer fits
    if (wordsOf({ synced: lines, plain: null }) !== wordsOf(lyrics)) {
      this.db.prepare("DELETE FROM lyrics_timing WHERE track_id = ?").run(trackId);
      return lyrics;
    }
    return { ...lyrics, synced: lines, timing: "mine" };
  }

  /** the lyrics as found, cached or looked up, before any kept timing */
  private async found(track: Track): Promise<Lyrics | null> {
    const hit = this.cached(track.id);
    if (hit) return hit.lyrics;
    let pending = this.inFlight.get(track.id);
    if (!pending) {
      pending = this.find(track)
        .then((lyrics) => {
          this.remember(track.id, lyrics);
          return lyrics;
        })
        .finally(() => this.inFlight.delete(track.id));
      this.inFlight.set(track.id, pending);
    }
    return pending;
  }

  async get(track: Track): Promise<Lyrics | null> {
    return this.withTiming(track.id, await this.found(track));
  }

  /**
   * How many telling words a song has, for its mood. Uses the lyrics if they're here already; otherwise LRCLIB is asked
   * once, and only the counts are kept. Null when nobody has written its words down.
   */
  async wordCounts(track: Track): Promise<WordCounts | null> {
    const here = this.cached(track.id)?.lyrics ?? (track.source === "local" ? await this.fromLocalFile(track).catch(() => null) : null);
    if (here) return here.instrumental ? null : countWords(textOf(here));
    const artist = cleanArtistName(track.artists[0]?.name ?? "");
    if (!artist) return null;
    const title = stripFeatures(track.title).replace(/\s*[([].*$/, "") || track.title;
    const results = (await lrclib("search", { track_name: title, artist_name: artist })) as LrclibRecord[] | null;
    // any recording of it will do: the words are the same
    const best = pickBest({ ...track, durationMs: 0 }, Array.isArray(results) ? results : []);
    const found = best && !best.instrumental ? (best.plainLyrics ?? best.syncedLyrics) : null;
    return found ? countWords(found.replace(/\[[^\]]*\]/g, " ")) : null;
  }

  /** keep the times you tapped in for a song's lines; they win over any timing found */
  async saveMyTiming(track: Track, lines: LyricLine[]): Promise<Lyrics | null> {
    const found = await this.found(track);
    if (!found || found.instrumental) return found;
    if (wordsOf({ synced: lines, plain: null }) !== wordsOf(found)) throw new Error("These lines aren't the song's lyrics");
    this.db
      .prepare(
        `INSERT INTO lyrics_timing (track_id, timing, lines, saved_at) VALUES (?, 'mine', ?, ?)
         ON CONFLICT(track_id) DO UPDATE SET timing = excluded.timing, lines = excluded.lines, saved_at = excluded.saved_at`,
      )
      .run(track.id, JSON.stringify(lines), new Date().toISOString());
    return this.get(track);
  }

  /** forget the times you tapped in */
  async clearMyTiming(track: Track): Promise<Lyrics | null> {
    this.db.prepare("DELETE FROM lyrics_timing WHERE track_id = ? AND timing = 'mine'").run(track.id);
    return this.get(track);
  }

  private async find(track: Track): Promise<Lyrics | null> {
    let fileWords: Lyrics | null = null;
    if (track.source === "local") {
      const fromFile = await this.fromLocalFile(track).catch(() => null);
      if (fromFile?.synced) return fromFile;
      fileWords = fromFile;
    }
    const youtube = track.source === "youtube" ? await this.sources.youtubeLyrics(track.sourceId).catch(() => null) : null;
    if (youtube?.synced) return youtube;
    const fromLibrary = await this.fromLrclib(track).catch(() => null);
    if (fromLibrary?.synced) return fromLibrary;
    const fromOriginal = await this.fromOriginal(track).catch(() => null);
    if (fromOriginal) return fromOriginal;
    const words = fileWords ?? youtube ?? fromLibrary;
    if (words) return words;
    if (INSTRUMENTAL_TITLE.test(track.title)) return { source: track.source === "local" ? "file" : "youtube", synced: [{ time: 0, text: INTERLUDE }], plain: null, instrumental: true };
    return null;
  }

  private async fromLrclib(track: Track): Promise<Lyrics | null> {
    const title = stripFeatures(track.title);
    const artist = cleanArtistName(track.artists[0]?.name ?? "");
    if (!artist) return null;
    // an exact lookup first; it needs the length to within a couple of seconds
    if (track.durationMs > 0) {
      const exact = (await lrclib("get", {
        track_name: title,
        artist_name: artist,
        ...(track.album?.title ? { album_name: track.album.title } : {}),
        duration: String(Math.round(track.durationMs / 1000)),
      })) as LrclibRecord | null;
      const lyrics = exact ? fromRecord(exact) : null;
      if (lyrics?.synced) return lyrics;
    }
    const results = (await lrclib("search", { track_name: title, artist_name: artist })) as LrclibRecord[] | null;
    const best = pickBest(track, Array.isArray(results) ? results : []);
    return best ? fromRecord(best) : null;
  }

  /** a slowed or sped-up edit: the original song's timed lines, stretched to the edit */
  private async fromOriginal(track: Track): Promise<Lyrics | null> {
    const edit = editOf(track.title);
    const seconds = track.durationMs / 1000;
    if (!edit || !(seconds > 0)) return null;
    const artist = cleanArtistName(track.artists[0]?.name ?? "");
    const names = originalTitles(track.title);
    // LRCLIB's records say how long the original is
    for (const name of names) {
      const results = (await lrclib("search", { q: name }).catch(() => null)) as LrclibRecord[] | null;
      const found = pickOriginal(name, artist, edit, seconds, Array.isArray(results) ? results : []);
      if (!found) continue;
      const lines = parseLrc(found.record.syncedLyrics!);
      if (lines.length === 0 || isInstrumental(lines)) continue;
      return {
        source: "lrclib",
        synced: stretch(lines, found.ratio),
        plain: found.record.plainLyrics ?? null,
        timing: "stretched",
        original: { title: found.record.trackName ?? name, artist: found.record.artistName ?? "" },
      };
    }
    // then the original recording on YouTube Music, with its own timed lyrics
    if (this.sources.originalOf) {
      for (const name of names.slice(0, 1)) {
        const original = await this.sources.originalOf(name, artist).catch(() => null);
        const ratio = original && !editOf(original.title) ? editRatio(edit, seconds, original.durationMs / 1000) : null;
        if (!original || !ratio || similarity(fold(name), coreTitle(original.title)) < 0.85) continue;
        const lyrics = await this.sources.youtubeLyrics(original.videoId).catch(() => null);
        if (!lyrics?.synced) continue;
        return { ...lyrics, synced: stretch(lyrics.synced, ratio), timing: "stretched", original: { title: original.title, artist: original.artist } };
      }
    }
    return null;
  }

  private async fromLocalFile(track: Track): Promise<Lyrics | null> {
    const path = this.sources.localPath(track.sourceId);
    if (!path) return null;
    const sidecar = await readFile(path.slice(0, path.length - extname(path).length) + ".lrc", "utf8").catch(() => null);
    if (sidecar) {
      const synced = parseLrc(sidecar);
      if (synced.length > 0) return { source: "file", synced, plain: null, timing: "exact" };
      if (sidecar.trim()) return { source: "file", synced: null, plain: sidecar.trim() };
    }
    const meta = await parseFile(path, { skipCovers: true });
    for (const tag of meta.common.lyrics ?? []) {
      const synced = (tag.syncText ?? [])
        .filter((s) => typeof s.timestamp === "number" && s.text?.trim())
        .map((s) => ({ time: (s.timestamp as number) / 1000, text: s.text.trim() }));
      if (synced.length > 0) return { source: "file", synced, plain: null, timing: "exact" };
      // some files keep a whole LRC document in the plain lyrics tag
      if (tag.text?.trim()) {
        const lrc = parseLrc(tag.text);
        if (lrc.length > 0 && !isInstrumental(lrc)) return { source: "file", synced: lrc, plain: null, timing: "exact" };
        return { source: "file", synced: null, plain: tag.text.trim() };
      }
    }
    return null;
  }
}
