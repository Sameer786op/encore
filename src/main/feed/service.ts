import type { DatabaseSync } from "node:sqlite";
import type { AlbumSummary, ArtistDetails, ArtistSummary, DailyMix, FeedStatus, HomeFeed, ReleaseItem, RemotePlaylist, Track } from "@shared/types";
import { trackId } from "@shared/types";
import { MOODS, moodById, type Mood, type MoodId } from "@shared/moods";
import type { Library } from "../library/library";
import type { Matcher } from "../matching/matcher";
import { fitsMood, moodsOfSong } from "@shared/moodOf";
import { classify } from "../matching/score";
import { fold, similarity } from "../matching/text";
import type { SongMoods } from "../moods/songMoods";
import { getSetting, mapLimit, setSetting } from "../settings";
import { belongs, describeMood, describePlaylist, groupByMood, inTurns, keyOf, pickSeeds, titleOf, weave, type MoodGroup, type MoodSong } from "./moods";
import { diffReleases, releasesForFeed, type SeenRelease } from "./releases";
import { buildTaste, forgottenFavourites, onRepeat, primaryArtist, seededRandom, shuffle, youtubeArtist, type Play, type SongTaste, type Taste } from "./taste";

// Builds the personal home page once a day: playlists by mood from your songs and new ones like them, new releases from
// your artists, songs on repeat and forgotten favourites. Also watches your artists for new releases in the background,
// and makes a mix for any mood when asked.

export interface FeedCatalog {
  searchArtists(query: string): Promise<ArtistSummary[]>;
  artist(id: string): Promise<ArtistDetails>;
  moodRadio(videoId: string, code: string): Promise<Track[]>;
  moodPlaylists(page: string): Promise<RemotePlaylist[]>;
  playlist(id: string, maxTracks?: number): Promise<{ name: string; tracks: Track[] }>;
}

/** a mood mix as kept in feed_cache; `version` counts the times New mix was pressed today */
interface MoodMixEntry {
  day: string;
  version: number;
  mix: DailyMix;
}

const ARTIST_ID_DAYS = 60;
const ARTIST_INFO_DAYS = 7;
const RELEASE_CHECK_HOURS = 1;
/** opening the app looks for new releases right away, unless that was done this recently */
const OPEN_CHECK_GAP_MS = 10 * 60_000;
const TOP_ARTISTS = 14;
const WATCH_ARTISTS = 30;
/** new searches allowed per build; everything found is cached for next time */
const RESOLVE_BUDGET = 60;
/** your most played songs looked at for their mood */
const MOOD_SONGS = 80;
const PLAYLISTS = 8;
const PLAYLIST_LENGTH = 30;
/** in each playlist: songs you haven't played, out of this many whose mood is looked at */
const NEW_SONGS = 16;
const LOOK_AT = 42;
/** and a few more for the playlist of new songs only */
const SPARE_SONGS = 5;

const today = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
const ageDays = (iso: string) => (Date.now() - Date.parse(iso)) / 86_400_000;

export class FeedService {
  private building: Promise<void> | null = null;
  private rebuild: Promise<void> | null = null;
  private checking: Promise<ReleaseItem[]> | null = null;
  private moodBuilds = new Map<MoodId, Promise<DailyMix>>();
  private status: FeedStatus = { building: false };
  private feedListeners = new Set<(feed: HomeFeed) => void>();
  private statusListeners = new Set<(status: FeedStatus) => void>();
  private timers: ReturnType<typeof setTimeout>[] = [];
  private disposed = false;

  constructor(
    private readonly db: DatabaseSync,
    private readonly library: Library,
    private readonly matcher: Matcher,
    private readonly catalog: FeedCatalog,
    private readonly notify: (releases: ReleaseItem[]) => void,
    private readonly moods: SongMoods,
  ) {}

  onChange(listener: (feed: HomeFeed) => void): () => void {
    this.feedListeners.add(listener);
    return () => this.feedListeners.delete(listener);
  }

  onStatus(listener: (status: FeedStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  getStatus(): FeedStatus {
    return this.status;
  }

  private setStatus(status: FeedStatus): void {
    this.status = status;
    for (const l of this.statusListeners) l(status);
  }

  /** today's feed if built, otherwise the last one */
  get(): HomeFeed | null {
    const feed = this.stored();
    if (!feed || feed.day !== today()) void this.build();
    return feed && this.withMoodMixes(feed);
  }

  private stored(): HomeFeed | null {
    const row = this.db.prepare("SELECT data FROM feed_cache WHERE key = 'home'").get() as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as HomeFeed) : null;
  }

  private save(feed: HomeFeed): void {
    // mood mixes are kept on their own
    const { moodMixes: _moodMixes, ...stored } = feed;
    this.put("home", stored, feed.builtAt);
    this.changed(stored);
  }

  private changed(feed: HomeFeed): void {
    const full = this.withMoodMixes(feed);
    for (const l of this.feedListeners) l(full);
  }

  private put(key: string, data: unknown, at = new Date().toISOString()): void {
    this.db
      .prepare("INSERT INTO feed_cache (key, data, built_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data, built_at = excluded.built_at")
      .run(key, JSON.stringify(data), at);
  }

  private withMoodMixes(feed: HomeFeed): HomeFeed {
    const day = today();
    const rows = this.db.prepare("SELECT data FROM feed_cache WHERE key LIKE 'mood:%' ORDER BY built_at DESC").all() as unknown as { data: string }[];
    const moodMixes = rows.map((r) => JSON.parse(r.data) as MoodMixEntry).filter((e) => e.day === day).map((e) => e.mix);
    return { ...feed, moodMixes };
  }

  start(): void {
    this.timers.push(setTimeout(() => void this.get(), 4_000));
    // every time the app opens, look for new releases straight away
    this.timers.push(setTimeout(() => this.checkReleasesOnOpen(), 6_000));
    this.timers.push(
      setInterval(() => {
        // left open past midnight: make the new day's feed
        this.get();
        void this.checkReleasesIfDue();
      }, 10 * 60_000),
    );
  }

  dispose(): void {
    this.disposed = true;
    this.timers.forEach((t) => clearTimeout(t));
  }

  // ---- following ----

  isFollowing(artistId: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM followed_artists WHERE artist_id = ?").get(artistId);
  }

  follow(artist: ArtistSummary, on: boolean): void {
    if (on) {
      this.db
        .prepare("INSERT OR IGNORE INTO followed_artists (artist_id, name, artwork, followed_at) VALUES (?, ?, ?, ?)")
        .run(artist.id, artist.name, artist.artwork ?? null, new Date().toISOString());
      // start watching right away; what's already out becomes the baseline
      void this.checkReleases([artist]);
    } else this.db.prepare("DELETE FROM followed_artists WHERE artist_id = ?").run(artist.id);
  }

  /**
   * Follow artists followed on a connected account. Names are looked up on YouTube Music
   * (a few per call; the rest wait for the next one). Returns the names handled.
   */
  async followFromAccount(artists: { name: string; id?: string; artwork?: string }[], lookups = 30): Promise<string[]> {
    const budget = { left: lookups };
    const handled: string[] = [];
    const found: ArtistSummary[] = [];
    for (const a of artists) {
      if (!a.id && budget.left <= 0) break;
      const artist = a.id ? { id: a.id, name: a.name, artwork: a.artwork } : await this.resolveArtist(a.name, undefined, budget);
      handled.push(a.name);
      if (artist && !this.isFollowing(artist.id)) found.push(artist);
    }
    const insert = this.db.prepare("INSERT OR IGNORE INTO followed_artists (artist_id, name, artwork, followed_at) VALUES (?, ?, ?, ?)");
    for (const artist of found) insert.run(artist.id, artist.name, artist.artwork ?? null, new Date().toISOString());
    // what they've already put out becomes the baseline, so only later releases count as new
    if (found.length > 0) void this.checkReleases(found);
    return handled;
  }

  private followed(): ArtistSummary[] {
    return (this.db.prepare("SELECT artist_id, name, artwork FROM followed_artists").all() as unknown as { artist_id: string; name: string; artwork: string | null }[]).map(
      (r) => ({ id: r.artist_id, name: r.name, artwork: r.artwork ?? undefined }),
    );
  }

  // ---- history ----

  private plays(): Play[] {
    const imported = this.db.prepare("SELECT title, artist, played_at, play_count, video_id FROM imported_plays").all() as unknown as {
      title: string;
      artist: string;
      played_at: string;
      play_count: number;
      video_id: string | null;
    }[];
    const own = this.db.prepare("SELECT t.data AS data, p.played_at AS played_at FROM plays p JOIN tracks t ON t.id = p.track_id").all() as unknown as {
      data: string;
      played_at: string;
    }[];
    return [
      ...imported.map((r) => ({ title: r.title, artist: r.artist, playedAt: r.played_at, count: r.play_count, videoId: r.video_id ?? undefined })),
      ...own.map((r) => {
        const track = JSON.parse(r.data) as Track;
        return { title: track.title, artist: track.artists[0]?.name ?? "", artistId: youtubeArtist(track), playedAt: r.played_at, count: 1, track };
      }),
    ];
  }

  private taste(): Taste {
    return buildTaste(
      this.plays(),
      this.library.snapshot().liked.map((l) => l.track),
    );
  }

  // ---- artists ----

  /** the YouTube Music artist for a name from your history */
  private async resolveArtist(name: string, knownId: string | undefined, budget: { left: number }): Promise<ArtistSummary | null> {
    const key = fold(name);
    const row = this.db.prepare("SELECT artist_id, name, artwork, checked_at FROM artist_ids WHERE name_key = ?").get(key) as
      | { artist_id: string | null; name: string | null; artwork: string | null; checked_at: string }
      | undefined;
    if (row && ageDays(row.checked_at) < ARTIST_ID_DAYS && (row.artist_id || !knownId)) {
      return row.artist_id ? { id: row.artist_id, name: row.name ?? name, artwork: row.artwork ?? undefined } : null;
    }
    if (budget.left <= 0) return knownId ? { id: knownId, name } : null;
    budget.left--;
    let found: ArtistSummary | null = null;
    try {
      const results = await this.catalog.searchArtists(name);
      found = (knownId ? results.find((a) => a.id === knownId) : undefined) ?? results.find((a) => similarity(fold(a.name), key) >= 0.9) ?? null;
    } catch {
      return knownId ? { id: knownId, name } : null;
    }
    if (!found && knownId) found = { id: knownId, name };
    this.db
      .prepare(
        `INSERT INTO artist_ids (name_key, artist_id, name, artwork, checked_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(name_key) DO UPDATE SET artist_id = excluded.artist_id, name = excluded.name, artwork = excluded.artwork, checked_at = excluded.checked_at`,
      )
      .run(key, found?.id ?? null, found?.name ?? null, found?.artwork ?? null, new Date().toISOString());
    return found;
  }

  private async artistInfo(id: string, maxAgeDays = ARTIST_INFO_DAYS): Promise<ArtistDetails | null> {
    const row = this.db.prepare("SELECT data, fetched_at FROM artist_info WHERE artist_id = ?").get(id) as { data: string; fetched_at: string } | undefined;
    if (row && ageDays(row.fetched_at) < maxAgeDays) return JSON.parse(row.data) as ArtistDetails;
    try {
      const info = await this.catalog.artist(id);
      this.db
        .prepare("INSERT INTO artist_info (artist_id, data, fetched_at) VALUES (?, ?, ?) ON CONFLICT(artist_id) DO UPDATE SET data = excluded.data, fetched_at = excluded.fetched_at")
        .run(id, JSON.stringify(info), new Date().toISOString());
      return info;
    } catch {
      return row ? (JSON.parse(row.data) as ArtistDetails) : null;
    }
  }

  private async topArtists(taste: Taste, count: number, budget: { left: number }): Promise<ArtistSummary[]> {
    const out: ArtistSummary[] = [];
    for (const a of taste.artists) {
      if (out.length >= count) break;
      const resolved = await this.resolveArtist(a.name, a.artistId, budget);
      if (resolved && !out.some((o) => o.id === resolved.id)) out.push(resolved);
    }
    return out;
  }

  // ---- songs ----

  /** a playable track for a song from your history, searching only within the budget */
  private async playable(song: SongTaste, budget: { left: number }): Promise<Track | null> {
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
    const source = { title: song.title, artists: [primaryArtist(song.artist)] };
    let candidates = this.matcher.cachedCandidates(source);
    if (!candidates && budget.left > 0) {
      budget.left--;
      candidates = await this.matcher.candidates(source).catch(() => null);
    }
    const best = candidates?.[0];
    return best && classify(source, best) === "matched" ? best.track : null;
  }

  private async playableList(songs: SongTaste[], budget: { left: number }, limit: number): Promise<Track[]> {
    const tracks = await mapLimit(songs, 3, (s) => this.playable(s, budget));
    return tracks.filter((t): t is Track => !!t).slice(0, limit);
  }

  // ---- building ----

  refresh(): Promise<void> {
    return this.build(true);
  }

  private build(force = false): Promise<void> {
    if (this.building) {
      if (!force) return this.building;
      // something changed during this build (new history, say): build again right after it
      this.rebuild ??= this.building.then(() => {
        this.rebuild = null;
        return this.build(true);
      });
      return this.rebuild;
    }
    this.building = this.doBuild(force)
      .catch((error) => console.warn(`[feed] build failed: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => {
        this.building = null;
        this.setStatus({ building: false });
      });
    return this.building;
  }

  private async doBuild(force: boolean): Promise<void> {
    const day = today();
    const cached = this.db.prepare("SELECT data FROM feed_cache WHERE key = 'home'").get() as { data: string } | undefined;
    if (!force && cached && (JSON.parse(cached.data) as HomeFeed).day === day) return;

    this.setStatus({ building: true, step: "Looking at what you've been playing" });
    const taste = this.taste();
    const budget = { left: RESOLVE_BUDGET };
    const hasHistory = taste.songs.length > 0;

    const artists = hasHistory ? await this.topArtists(taste, TOP_ARTISTS, budget) : [];
    const repeat = await this.playableList(onRepeat(taste), budget, 12);
    const rediscover = await this.playableList(forgottenFavourites(taste), budget, 12);
    if (this.disposed) return;
    const feed: HomeFeed = {
      day,
      builtAt: new Date().toISOString(),
      hasHistory,
      mixes: [],
      newReleases: this.releasesForFeed(artists),
      topArtists: artists.slice(0, 12),
      onRepeat: repeat,
      rediscover,
    };

    if (hasHistory) {
      this.setStatus({ building: true, step: "Finding the mood of your songs" });
      // the first time there's nothing to show meanwhile, so each playlist comes up as it's made
      const first = !cached || (JSON.parse(cached.data) as HomeFeed).mixes.length === 0;
      if (first) this.save(feed);
      const songs = await this.moodSongs(taste, budget);
      this.setStatus({ building: true, step: "Making your playlists" });
      feed.mixes = await this.makePlaylists(songs, taste, day, (mixes) => first && !this.disposed && this.save({ ...feed, mixes }));
      if (this.disposed) return;
    }
    this.save(feed);
  }

  // ---- playlists by mood ----

  /** your most played and liked songs, with what their mood is worked out from */
  private async moodSongs(taste: Taste, budget: { left: number }): Promise<MoodSong[]> {
    const songs = await mapLimit(taste.songs.slice(0, MOOD_SONGS), 3, async (song): Promise<MoodSong | null> => {
      const track = await this.playable(song, budget);
      return track && { track, signs: await this.moods.signs(track), score: song.score };
    });
    return songs.filter((s): s is MoodSong => !!s);
  }

  /** a playlist for each mood you play, half yours and half new to you, and one of new songs only */
  private async makePlaylists(songs: MoodSong[], taste: Taste, day: string, onEach: (mixes: DailyMix[]) => void): Promise<DailyMix[]> {
    const mixes: DailyMix[] = [];
    // by name and by id: a radio opens with the song it was asked for, sometimes under a longer name
    const heard = new Set([...taste.songs.map((s) => s.key), ...songs.map((s) => s.track.id)]);
    const used = new Set<string>();
    const spare: Track[] = [];
    for (const group of groupByMood(songs).slice(0, PLAYLISTS)) {
      if (this.disposed) return mixes;
      const random = seededRandom(`${day}:${group.id}`);
      // songs already in another playlist only when there are few others
      const left = group.songs.filter((s) => !used.has(s.track.id));
      const yours = left.length >= 6 ? left : group.songs;
      const seeds = pickSeeds(yours.filter((s) => s.track.source === "youtube"), random);
      const fresh = await this.newSongs(group, seeds, heard, NEW_SONGS + SPARE_SONGS);
      for (const track of fresh) heard.add(keyOf(track));
      spare.push(...fresh.slice(NEW_SONGS));
      const tracks = weave(yours.slice(0, 24).map((s) => s.track), fresh.slice(0, NEW_SONGS), random, PLAYLIST_LENGTH);
      for (const track of tracks) used.add(track.id);
      if (tracks.length < 6) continue;
      mixes.push({ id: `made-${group.id}`, title: titleOf(group), description: describePlaylist(tracks), artists: await this.seedArtists(seeds), tracks, mood: group.mood });
      onEach([...mixes]);
    }
    if (spare.length >= 10) {
      const tracks = weave([], shuffle(spare, seededRandom(`${day}:new`)), seededRandom(day), PLAYLIST_LENGTH);
      mixes.splice(2, 0, { id: "made-new", title: "New to you", description: describePlaylist(tracks), artists: [], tracks });
    }
    return mixes;
  }

  /** songs you haven't played from radios tuned to the mood, each looked at to see that it really has it: a tuned radio
   *  strays, above all from sad Hindi songs into love songs */
  private async newSongs(group: Pick<MoodGroup, "mood" | "flavour">, seeds: Track[], heard: Set<string>, want: number): Promise<Track[]> {
    const { code } = moodById(group.mood);
    const radios = await Promise.all(seeds.map((s) => this.catalog.moodRadio(s.sourceId, code).catch(() => [] as Track[])));
    const candidates = inTurns(radios, heard).slice(0, LOOK_AT);
    const out: Track[] = [];
    for (let i = 0; i < candidates.length && out.length < want && !this.disposed; i += 6) {
      const some = await mapLimit(candidates.slice(i, i + 6), 3, async (track) => ({ track, signs: await this.moods.signs(track) }));
      // one that can't be looked at now is taken on the radio's word
      out.push(...some.filter(({ signs }) => !signs || belongs(signs, group)).map(({ track }) => track));
    }
    return out.slice(0, want);
  }

  /** today's mix for a mood, made now if there isn't one yet; `fresh` makes a different one */
  moodMix(id: MoodId, fresh = false): Promise<DailyMix> {
    const running = this.moodBuilds.get(id);
    if (running) return running;
    const build = this.buildMoodMix(id, fresh).finally(() => this.moodBuilds.delete(id));
    this.moodBuilds.set(id, build);
    return build;
  }

  private async buildMoodMix(id: MoodId, fresh: boolean): Promise<DailyMix> {
    const mood = moodById(id);
    const day = today();
    const row = this.db.prepare("SELECT data FROM feed_cache WHERE key = ?").get(`mood:${id}`) as { data: string } | undefined;
    const cached = row ? (JSON.parse(row.data) as MoodMixEntry) : null;
    if (!fresh && cached?.day === day) return cached.mix;
    const version = cached?.day === day ? cached.version + 1 : 0;
    const random = seededRandom(`${day}:${id}:${version}`);

    // your songs of that mood, and with fewer than three your top songs too, since any song's radio can be tuned
    const taste = this.taste();
    const songs = (await this.moodSongs(taste, { left: 5 })).filter((s) => s.track.source === "youtube");
    const fitting = songs.filter((s) => s.signs && fitsMood(s.signs, id));
    const chosen = pickSeeds(fitting, random);
    const seeds = [...chosen, ...pickSeeds(songs.filter((s) => !fitting.includes(s)), random, 3 - chosen.length)];
    const yours = fitting.map((s) => s.track);

    const [found, artists] = await Promise.all([this.newSongs({ mood: id, flavour: null }, seeds, new Set(taste.songs.map((s) => s.key)), 24), this.seedArtists(seeds)]);
    let tracks = found.length > 0 ? weave(yours, found, random, 40) : [];
    // nothing played yet, or the radios didn't answer: YouTube Music's own playlists for the mood
    const fromYouTubeMusic = tracks.length < 12;
    if (fromYouTubeMusic) tracks = await this.moodFromYouTubeMusic(mood, random);
    if (tracks.length < 8) throw new Error(`Couldn't make a ${mood.name} mix right now. Check your connection and try again.`);

    const mix: DailyMix = {
      id: `mood-${id}`,
      title: `${mood.name} Mix`,
      description: describeMood(mood, fromYouTubeMusic ? [] : seeds, (t) => yours.includes(t)),
      artists: fromYouTubeMusic ? [] : artists,
      tracks,
      mood: id,
    };
    this.put(`mood:${id}`, { day, version, mix } satisfies MoodMixEntry);
    const home = this.stored();
    if (home) this.changed(home);
    return mix;
  }

  /** which moods these songs suit, weighted by how often each was played: biggest first, each with its share */
  async moodsOf(songs: { track: Track; plays: number }[]): Promise<{ id: MoodId; share: number }[]> {
    const looked = await mapLimit(songs, 3, async (song) => {
      const signs = await this.moods.signs(song.track);
      return { plays: song.plays, moods: signs ? moodsOfSong(signs) : [] };
    });
    const known = looked.filter((s) => s.moods.length > 0);
    const total = known.reduce((sum, s) => sum + s.plays, 0);
    if (total === 0) return [];
    return MOODS.map((mood) => ({ id: mood.id, share: known.filter((s) => s.moods.includes(mood.id)).reduce((sum, s) => sum + s.plays, 0) / total }))
      .filter((m) => m.share > 0)
      .sort((a, b) => b.share - a.share)
      .slice(0, 3);
  }

  private async seedArtists(seeds: Track[]): Promise<ArtistSummary[]> {
    const budget = { left: 3 };
    const out: ArtistSummary[] = [];
    for (const seed of seeds) {
      const lead = seed.artists[0];
      if (!lead) continue;
      const found = await this.resolveArtist(primaryArtist(lead.name), lead.id, budget);
      if (found && !out.some((a) => a.id === found.id)) out.push(found);
    }
    return out;
  }

  private async moodFromYouTubeMusic(mood: Mood, random: () => number): Promise<Track[]> {
    const playlists = await this.catalog.moodPlaylists(mood.page).catch(() => [] as RemotePlaylist[]);
    const picks = shuffle(playlists.slice(0, 8), random).slice(0, 2);
    const lists = await Promise.all(picks.map((p) => this.catalog.playlist(p.id, 60).then((l) => shuffle(l.tracks, random), () => [] as Track[])));
    return weave([], inTurns(lists, new Set()), random, 40);
  }

  // ---- new releases ----

  private allSeen(): SeenRelease[] {
    return (this.db.prepare("SELECT data, first_seen_at, baseline FROM releases_seen").all() as unknown as { data: string; first_seen_at: string; baseline: number }[]).map(
      (r) => {
        const { album, artist } = JSON.parse(r.data) as { album: AlbumSummary; artist: ArtistSummary };
        return { album, artist, firstSeenAt: r.first_seen_at, baseline: r.baseline === 1 };
      },
    );
  }

  private releasesForFeed(ranked: ArtistSummary[]): ReleaseItem[] {
    const rank = new Map(ranked.map((a, i) => [a.id, i]));
    for (const f of this.followed()) if (!rank.has(f.id)) rank.set(f.id, ranked.length);
    // only artists you still care about
    const relevant = this.allSeen().filter((r) => rank.has(r.artist.id));
    return releasesForFeed(relevant, rank);
  }

  /** for opening the app or bringing it back from the tray */
  /** look for new releases unless that was done in the last 10 minutes: on opening the app, or from Home */
  checkReleasesOnOpen(): Promise<void> {
    return this.checkReleasesIfDue(OPEN_CHECK_GAP_MS).catch(() => undefined);
  }

  private async checkReleasesIfDue(gapMs = RELEASE_CHECK_HOURS * 3_600_000): Promise<void> {
    const last = getSetting(this.db, "releases.lastCheck");
    if (last && Date.now() - Date.parse(last) < gapMs) return;
    setSetting(this.db, "releases.lastCheck", new Date().toISOString());
    const budget = { left: 20 };
    const artists = [...this.followed(), ...(await this.topArtists(this.taste(), WATCH_ARTISTS, budget))];
    await this.checkReleases(artists, gapMs);
  }

  /** look at each artist's releases, using what was fetched within `maxAgeMs`; returns the ones that are new since last time */
  checkReleases(artists: ArtistSummary[], maxAgeMs = RELEASE_CHECK_HOURS * 3_600_000): Promise<ReleaseItem[]> {
    // checks queue up one after another, so each one looks at its own artists
    const run = (this.checking ?? Promise.resolve([] as ReleaseItem[])).catch(() => [] as ReleaseItem[]).then(() => this.doCheck(artists, maxAgeMs));
    this.checking = run;
    void run.finally(() => {
      if (this.checking === run) this.checking = null;
    });
    return run;
  }

  private async doCheck(artists: ArtistSummary[], maxAgeMs: number): Promise<ReleaseItem[]> {
    const unique = artists.filter((a, i) => artists.findIndex((b) => b.id === a.id) === i);
    const fresh: SeenRelease[] = [];
    await mapLimit(unique, 2, async (artist) => {
      if (this.disposed) return;
      const info = await this.artistInfo(artist.id, maxAgeMs / 86_400_000);
      if (!info) return;
      const seen = new Set(
        (this.db.prepare("SELECT release_id FROM releases_seen WHERE artist_id = ?").all(artist.id) as unknown as { release_id: string }[]).map((r) => r.release_id),
      );
      const who: ArtistSummary = { id: artist.id, name: info.name || artist.name, artwork: artist.artwork };
      const added = diffReleases(who, [...info.albums, ...info.singles], seen, seen.size === 0);
      const insert = this.db.prepare("INSERT OR IGNORE INTO releases_seen (release_id, artist_id, data, first_seen_at, baseline) VALUES (?, ?, ?, ?, ?)");
      for (const r of added) {
        insert.run(r.album.id, artist.id, JSON.stringify({ album: r.album, artist: r.artist }), r.firstSeenAt, r.baseline ? 1 : 0);
        if (!r.baseline) fresh.push(r);
      }
    });

    // refresh the home page's list so new releases show up without waiting a day
    const cached = this.db.prepare("SELECT data FROM feed_cache WHERE key = 'home'").get() as { data: string } | undefined;
    if (cached) {
      const feed = JSON.parse(cached.data) as HomeFeed;
      this.save({ ...feed, newReleases: this.releasesForFeed(feed.topArtists) });
    }
    const items = fresh.map((r) => ({ album: r.album, artist: r.artist, firstSeenAt: r.firstSeenAt, isNew: true }));
    if (items.length > 0 && getSetting(this.db, "notifications.releases") !== "off") this.notify(items);
    return items;
  }

  setNotifications(on: boolean): void {
    setSetting(this.db, "notifications.releases", on ? "on" : "off");
  }
}
