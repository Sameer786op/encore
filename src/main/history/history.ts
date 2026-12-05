import type { DatabaseSync } from "node:sqlite";
import type { HistorySource, ImportOrigin, ListeningInsights, Rewind, RewindMonth, SourceTrack, TopSong, Track } from "@shared/types";
import { trackId } from "@shared/types";
import { transaction } from "../db";
import type { ImportedPlay } from "../imports/exports/types";
import type { Matcher } from "../matching/matcher";
import { classify } from "../matching/score";
import { cleanArtistName, fold, songKey, splitArtists } from "../matching/text";

// Listening history from other services, kept next to Vyse Music's own plays,
// and the numbers behind the "Your listening" page.

interface SongRow {
  song_key: string;
  title: string;
  artist: string;
  album: string | null;
  video_id: string | null;
  plays: number;
  ms: number;
}

interface Song {
  key: string;
  title: string;
  artist: string;
  album?: string;
  plays: number;
  ms: number;
  track?: Track;
  videoId?: string;
}

const TOP_SONGS = 100;
const TOP_ARTISTS = 24;
/** how many songs and artists a month's Rewind names */
const REWIND_TOP = 5;
/** how many of the month's top songs say what mood it was */
const MOOD_SONGS = 12;

/** one listen in a month, from either history */
interface MonthPlay {
  at: Date;
  ms: number;
  plays: number;
  key: string;
  title: string;
  artist: string;
  album?: string;
  track?: Track;
  videoId?: string;
}

/** a local date as 2026-11-14 */
const dayOf = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;

export class ListeningHistory {
  constructor(
    private readonly db: DatabaseSync,
    private readonly matcher: Matcher,
  ) {}

  /** saves plays, skipping any already imported; returns how many were new */
  add(origin: ImportOrigin, plays: ImportedPlay[]): number {
    return transaction(this.db, () => {
      const insert = this.db.prepare(
        `INSERT OR IGNORE INTO imported_plays (origin, played_at, played_ms, play_count, title, artist, album, song_key, external_id, video_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      let added = 0;
      for (const p of plays) {
        const result = insert.run(
          p.origin ?? origin,
          p.playedAt,
          Math.round(p.playedMs),
          p.playCount,
          p.title,
          p.artist,
          p.album ?? null,
          songKey(p.artist, p.title),
          p.externalId ?? null,
          p.videoId ?? null,
        );
        added += Number(result.changes);
      }
      return added;
    });
  }

  removeOrigin(origin: ImportOrigin): void {
    this.db.prepare("DELETE FROM imported_plays WHERE origin = ?").run(origin);
  }

  sources(): HistorySource[] {
    return this.db
      .prepare("SELECT origin, SUM(play_count) AS plays, MIN(played_at) AS firstAt, MAX(played_at) AS lastAt FROM imported_plays GROUP BY origin ORDER BY plays DESC")
      .all() as unknown as HistorySource[];
  }

  private songs(): Song[] {
    const byKey = new Map<string, Song>();
    const imported = this.db
      .prepare(
        `SELECT song_key, MAX(title) AS title, MAX(artist) AS artist, MAX(album) AS album, MAX(video_id) AS video_id,
                SUM(play_count) AS plays, SUM(played_ms) AS ms
         FROM imported_plays GROUP BY song_key`,
      )
      .all() as unknown as SongRow[];
    for (const r of imported) {
      byKey.set(r.song_key, { key: r.song_key, title: r.title, artist: r.artist, album: r.album ?? undefined, plays: r.plays, ms: r.ms, videoId: r.video_id ?? undefined });
    }

    // Vyse Music's own plays count too
    const own = this.db
      .prepare("SELECT t.data AS data, COUNT(*) AS plays, SUM(p.played_ms) AS ms FROM plays p JOIN tracks t ON t.id = p.track_id GROUP BY p.track_id")
      .all() as unknown as { data: string; plays: number; ms: number }[];
    for (const r of own) {
      const track = JSON.parse(r.data) as Track;
      const artist = track.artists[0]?.name ?? "";
      const key = songKey(artist, track.title);
      const song = byKey.get(key);
      if (song) {
        song.plays += r.plays;
        song.ms += r.ms;
        song.track ??= track;
      } else byKey.set(key, { key, title: track.title, artist, album: track.album?.title, plays: r.plays, ms: r.ms, track });
    }
    return [...byKey.values()];
  }

  /** a playable track when we already know one, without searching */
  private knownTrack(song: Song): Track | undefined {
    if (song.track) return song.track;
    if (song.videoId) {
      return {
        id: trackId("youtube", song.videoId),
        source: "youtube",
        sourceId: song.videoId,
        title: song.title,
        artists: [{ name: song.artist }],
        durationMs: 0,
        artwork: `https://i.ytimg.com/vi/${song.videoId}/hqdefault.jpg`,
      };
    }
    const source = this.sourceOf(song);
    const best = this.matcher.cachedCandidates(source)?.[0];
    return best && classify(source, best) === "matched" ? best.track : undefined;
  }

  private sourceOf(song: Song): SourceTrack {
    return { title: song.title, artists: splitArtists(song.artist), album: song.album, videoId: song.videoId, track: song.track };
  }

  /** the months with any listening, newest first, counted in your time */
  rewindMonths(): RewindMonth[] {
    const rows = this.db
      .prepare(
        `SELECT ym, SUM(plays) AS plays, SUM(ms) AS ms FROM (
           SELECT strftime('%Y-%m', played_at, 'localtime') AS ym, play_count AS plays, played_ms AS ms FROM imported_plays
           UNION ALL SELECT strftime('%Y-%m', played_at, 'localtime'), 1, played_ms FROM plays)
         WHERE ym IS NOT NULL GROUP BY ym ORDER BY ym DESC`,
      )
      .all() as unknown as { ym: string; plays: number; ms: number }[];
    return rows
      .map((r) => ({ year: Number(r.ym.slice(0, 4)), month: Number(r.ym.slice(5, 7)), plays: r.plays, ms: r.ms }))
      .filter((m) => m.year > 1990 && m.month >= 1 && m.month <= 12);
  }

  /** every play in [from, to), from both histories */
  private playsBetween(from: Date, to: Date): MonthPlay[] {
    const range = [from.toISOString(), to.toISOString()];
    const own = (
      this.db
        .prepare("SELECT p.played_at, p.played_ms, t.data FROM plays p JOIN tracks t ON t.id = p.track_id WHERE p.played_at >= ? AND p.played_at < ?")
        .all(...range) as unknown as { played_at: string; played_ms: number; data: string }[]
    ).map((r): MonthPlay => {
      const track = JSON.parse(r.data) as Track;
      const artist = track.artists[0]?.name ?? "";
      return { at: new Date(r.played_at), ms: r.played_ms, plays: 1, key: songKey(artist, track.title), title: track.title, artist, album: track.album?.title, track };
    });
    const imported = (
      this.db
        .prepare("SELECT played_at, played_ms, play_count, title, artist, album, song_key, video_id FROM imported_plays WHERE played_at >= ? AND played_at < ?")
        .all(...range) as unknown as { played_at: string; played_ms: number; play_count: number; title: string; artist: string; album: string | null; song_key: string; video_id: string | null }[]
    ).map(
      (r): MonthPlay => ({
        at: new Date(r.played_at),
        ms: r.played_ms,
        plays: r.play_count,
        key: r.song_key,
        title: r.title,
        artist: r.artist,
        album: r.album ?? undefined,
        videoId: r.video_id ?? undefined,
      }),
    );
    return [...own, ...imported].filter((p) => !Number.isNaN(p.at.getTime()));
  }

  /** a month of listening as a story: how long, what, who, when, and what was new. The moods come from the feed,
   *  which asks YouTube Music about `moodSongs` */
  rewind(year: number, month: number): Omit<Rewind, "moods"> & { moodSongs: { track: Track; plays: number }[] } {
    const from = new Date(year, month - 1, 1);
    const to = new Date(year, month, 1);
    const plays = this.playsBetween(from, to);

    const songs = new Map<string, Song>();
    const artists = new Map<string, { name: string; plays: number; ms: number; artwork?: string; best: number }>();
    const days = new Map<string, number>();
    const hours = Array.from({ length: 24 }, () => 0);
    for (const p of plays) {
      const song = songs.get(p.key) ?? { key: p.key, title: p.title, artist: p.artist, album: p.album, plays: 0, ms: 0 };
      song.plays += p.plays;
      song.ms += p.ms;
      song.track ??= p.track;
      song.videoId ??= p.videoId;
      songs.set(p.key, song);
      const day = dayOf(p.at);
      days.set(day, (days.get(day) ?? 0) + p.ms);
      hours[p.at.getHours()] += p.plays;
    }
    for (const song of songs.values()) {
      const name = splitArtists(cleanArtistName(song.artist))[0] ?? song.artist;
      const key = fold(name);
      if (!key || key === "unknown artist") continue;
      const entry = artists.get(key) ?? { name, plays: 0, ms: 0, best: 0 };
      entry.plays += song.plays;
      entry.ms += song.ms;
      // their cover: the one of their songs you played most
      const artwork = this.knownTrack(song)?.artwork;
      if (artwork && song.plays > entry.best) {
        entry.artwork = artwork;
        entry.best = song.plays;
      }
      artists.set(key, entry);
    }

    const ranked = [...songs.values()].sort((a, b) => b.plays - a.plays || b.ms - a.ms);
    const toTopSong = (song: Song): TopSong => ({ key: song.key, title: song.title, artist: song.artist, plays: song.plays, ms: song.ms, track: this.knownTrack(song), source: this.sourceOf(song) });

    // songs first heard this month: none of their plays, in either history, came before it
    const before = from.toISOString();
    const heardBefore = new Set<string>([
      ...(
        this.db.prepare("SELECT DISTINCT song_key FROM imported_plays WHERE played_at < ?").all(before) as unknown as { song_key: string }[]
      ).map((r) => r.song_key),
      ...(
        this.db.prepare("SELECT DISTINCT t.data FROM plays p JOIN tracks t ON t.id = p.track_id WHERE p.played_at < ?").all(before) as unknown as { data: string }[]
      ).map((r) => {
        const track = JSON.parse(r.data) as Track;
        return songKey(track.artists[0]?.name ?? "", track.title);
      }),
    ]);
    const firstHeard = ranked.filter((s) => !heardBefore.has(s.key));
    // the first month you have any history for isn't full of discoveries, just of the start of the history
    const anyBefore = heardBefore.size > 0;

    const previous = this.playsBetween(new Date(year, month - 2, 1), from);
    const best = [...days.entries()].sort((a, b) => b[1] - a[1])[0];

    return {
      year,
      month,
      totals: {
        ms: plays.reduce((s, p) => s + p.ms, 0),
        plays: plays.reduce((s, p) => s + p.plays, 0),
        songs: songs.size,
        artists: artists.size,
        days: days.size,
      },
      previousMs: previous.length > 0 ? previous.reduce((s, p) => s + p.ms, 0) : null,
      topSongs: ranked.slice(0, REWIND_TOP).map(toTopSong),
      topArtists: [...artists.values()]
        .sort((a, b) => b.plays - a.plays || b.ms - a.ms)
        .slice(0, REWIND_TOP)
        .map(({ name, plays, ms, artwork }) => ({ name, plays, ms, ...(artwork ? { artwork } : {}) })),
      bestDay: best ? { date: best[0], ms: best[1] } : null,
      hours,
      discoveries: anyBefore ? { count: firstHeard.length, top: firstHeard[0] ? toTopSong(firstHeard[0]) : null } : { count: 0, top: null },
      moodSongs: ranked
        .map((song) => ({ track: this.knownTrack(song), plays: song.plays }))
        .filter((s): s is { track: Track; plays: number } => s.track?.source === "youtube")
        .slice(0, MOOD_SONGS),
    };
  }

  insights(): ListeningInsights {
    const songs = this.songs();
    const top = [...songs].sort((a, b) => b.plays - a.plays || b.ms - a.ms).slice(0, TOP_SONGS);

    const artists = new Map<string, { name: string; plays: number; ms: number }>();
    for (const song of songs) {
      const name = splitArtists(cleanArtistName(song.artist))[0] ?? song.artist;
      const key = fold(name);
      if (!key || key === "unknown artist") continue;
      const entry = artists.get(key) ?? { name, plays: 0, ms: 0 };
      entry.plays += song.plays;
      entry.ms += song.ms;
      artists.set(key, entry);
    }

    const span = this.db
      .prepare(
        `SELECT MIN(first) AS firstAt, MAX(last) AS lastAt FROM (
           SELECT MIN(played_at) AS first, MAX(played_at) AS last FROM imported_plays
           UNION ALL SELECT MIN(played_at), MAX(played_at) FROM plays)`,
      )
      .get() as { firstAt: string | null; lastAt: string | null };

    const years = this.db
      .prepare(
        // the year where you are: a play just after midnight on New Year's Day counts for the new year
        `SELECT CAST(year AS INTEGER) AS year, SUM(plays) AS plays, SUM(ms) AS ms FROM (
           SELECT strftime('%Y', played_at, 'localtime') AS year, play_count AS plays, played_ms AS ms FROM imported_plays
           UNION ALL SELECT strftime('%Y', played_at, 'localtime'), 1, played_ms FROM plays)
         GROUP BY year ORDER BY year`,
      )
      .all() as unknown as { year: number; plays: number; ms: number }[];

    const topSongs: TopSong[] = top.map((song) => ({
      key: song.key,
      title: song.title,
      artist: song.artist,
      plays: song.plays,
      ms: song.ms,
      track: this.knownTrack(song),
      source: this.sourceOf(song),
    }));

    return {
      totals: {
        plays: songs.reduce((s, x) => s + x.plays, 0),
        ms: songs.reduce((s, x) => s + x.ms, 0),
        songs: songs.length,
        artists: artists.size,
        firstAt: span.firstAt ?? undefined,
        lastAt: span.lastAt ?? undefined,
      },
      sources: this.sources(),
      topSongs,
      topArtists: [...artists.values()].sort((a, b) => b.plays - a.plays).slice(0, TOP_ARTISTS),
      years: years.filter((y) => Number.isFinite(y.year) && y.year > 1990),
    };
  }
}
