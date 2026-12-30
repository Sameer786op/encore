// Data shapes shared by the main process and the UI.

import type { AppAbout } from "./about";
import type { MailResult, MailWay } from "./feedback";
import type { MoodId } from "./moods";
import type { GlobalCommand, GlobalKeysConfig, GlobalKeyState } from "./shortcuts";
import type { StationKind, YouTubeQuality } from "./sources";

/** YouTube Music, a file on this computer, a song on Audius, or a radio station that's on the air */
export type TrackSource = "youtube" | "local" | "audius" | "station";

export interface ArtistRef {
  id?: string;
  name: string;
}

export interface AlbumRef {
  id?: string;
  title: string;
}

export interface Track {
  /** globally unique: `${source}:${sourceId}` */
  id: string;
  source: TrackSource;
  sourceId: string;
  title: string;
  artists: ArtistRef[];
  album?: AlbumRef;
  durationMs: number;
  artwork?: string;
  explicit?: boolean;
  /** ReplayGain from a local file's tags, in dB */
  gainDb?: number;
  /** its page on the web, where that can't be worked out from its id */
  link?: string;
}

/** a radio station: it has no length, nowhere to seek to, and no end */
export const isLive = (track: Pick<Track, "source"> | null | undefined): boolean => track?.source === "station";

/** a radio station from the directory; it plays as a track of its own */
export interface Station {
  track: Track;
  /** "MP3" or "AAC" */
  codec: string;
  /** what it broadcasts at, or 0 when the directory doesn't know */
  kbps: number;
  country?: string;
}

/** what the station that's on is playing, and what it really broadcasts at */
export interface StationNow {
  /** the station's own id, without "station:" */
  id: string;
  song: string | null;
  quality?: StreamQuality;
}

export interface AlbumSummary {
  id: string;
  title: string;
  artists: ArtistRef[];
  year?: string;
  kind?: string;
  artwork?: string;
}

export interface ArtistSummary {
  id: string;
  name: string;
  subtitle?: string;
  artwork?: string;
}

export interface SearchResults {
  /** what was typed */
  query: string;
  /** the spelling the results are for, when YouTube Music corrected what was typed */
  showingFor?: string;
  /** a spelling YouTube Music thinks was meant; the results are still for what was typed */
  didYouMean?: string;
  /** other searches to try, likeliest first */
  related: string[];
  /** no song or video holds the words searched, so the song may not be there */
  noExactMatch?: boolean;
  top?: { kind: "track"; track: Track } | { kind: "album"; album: AlbumSummary } | { kind: "artist"; artist: ArtistSummary };
  tracks: Track[];
  albums: AlbumSummary[];
  artists: ArtistSummary[];
  videos: Track[];
  playlists: RemotePlaylist[];
  /** pass to catalog.searchMore for the next page of songs */
  moreSongs?: string;
  /** pass to catalog.searchMore for the next page of videos */
  moreVideos?: string;
}

/** the tabs over search results: YouTube Music's, three of which ask it for just that kind, then the other free sources */
export type SearchTab = "all" | "songs" | "videos" | "artists" | "albums" | "playlists" | "audius" | "radio";
export type SearchKind = "artists" | "albums" | "playlists";

export interface SearchKindResults {
  artists: ArtistSummary[];
  albums: AlbumSummary[];
  playlists: RemotePlaylist[];
}

/** what YouTube Music suggests while typing: searches, and things to open right away */
export interface SearchSuggestions {
  queries: string[];
  items: SuggestedItem[];
}

export type SuggestedItem =
  | { kind: "track"; track: Track; subtitle: string }
  | { kind: "artist"; artist: ArtistSummary; subtitle: string }
  | { kind: "album"; album: AlbumSummary; subtitle: string }
  | { kind: "playlist"; playlist: RemotePlaylist; subtitle: string };

/** the format a song plays in, as it really is */
export interface StreamQuality {
  /** "opus", "mp4a.40.2", "mp3", "flac"… */
  codec: string;
  kbps: number;
  /** 0 when it isn't known */
  sampleRate: number;
  /** a file that lost nothing when it was made smaller */
  lossless?: boolean;
  /** how finely a lossless file's loudness is written down: 16 on a CD, 24 for hi-res */
  bits?: number;
  /** YouTube Premium's 256 kbps audio, through the person's own account */
  premium?: boolean;
}

/** a playlist on YouTube Music, such as a chart */
export interface RemotePlaylist {
  id: string;
  title: string;
  subtitle?: string;
  artwork?: string;
}

export interface RemotePlaylistDetails extends RemotePlaylist {
  description?: string;
  tracks: Track[];
}

export interface AlbumDetails extends AlbumSummary {
  description?: string;
  tracks: Track[];
}

export interface ArtistDetails extends ArtistSummary {
  description?: string;
  topTracks: Track[];
  albums: AlbumSummary[];
  singles: AlbumSummary[];
  /** "Fans might also like" */
  related: ArtistSummary[];
}

export interface HomeSection {
  title: string;
  tracks: Track[];
  albums: AlbumSummary[];
  playlists: RemotePlaylist[];
}

export interface LikedTrack {
  track: Track;
  likedAt: string;
}

export interface PlaylistItem {
  itemId: string;
  track: Track;
  addedAt: string;
}

export interface Playlist {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  items: PlaylistItem[];
  /** set when it mirrors a playlist on a connected account; it then changes only when that one does */
  synced?: { service: AccountService; remoteId: string };
}

/** opening Vyse Music when Windows starts */
export interface StartupStatus {
  /** an installed copy, which can do this (not one from the Microsoft Store, run from source, or under test) */
  available: boolean;
  /** Windows opens it at sign-in */
  on: boolean;
  /** this run was opened that way, so nothing starts playing by itself */
  openedAtLogin: boolean;
  /** the page is back after it crashed in the middle of a song */
  afterCrash?: boolean;
}

/** the reason a song couldn't play when YouTube wants to know whether this is a person: it does that now and then, and a moment later the
 *  same song is fine. The player waits a little and asks again, instead of asking for one song after another */
export const NEEDS_A_MOMENT = "YouTube is asking this computer to prove it isn't a bot; that usually clears in a few minutes";
/** the reason a song couldn't play when the connection is there, but YouTube's answers don't get through it in time */
export const TOO_SLOW = "YouTube didn't answer in time";
/** the reason a song couldn't play when nothing could reach YouTube at all: the player waits on the song instead of skipping */
export const NO_CONNECTION = "there's no internet connection";
/**
 * YouTube sent only the start of the song and refused the rest, as it has done to many listeners without an account
 * since December 2026. Every song gets the same answer, so the player waits on this one instead of skipping.
 */
export const NEEDS_ACCOUNT = "YouTube isn't sending whole songs to people who aren't signed in right now";
/** the same refusal, with a YouTube Music account already connected */
export const HELD_BACK = "YouTube isn't sending whole songs to this computer right now";

/** a radio station that sends less than it takes to play it, and one that keeps to its own country: no use trying again */
export const STATION_SLOW = "it's coming through too slowly right now";
export const STATION_ELSEWHERE = "it doesn't broadcast to this country";

// ---- who's signed in to Vyse Music, with Google ----

export interface Profile {
  name: string;
  firstName: string;
  email?: string;
  photo?: string;
}

export interface ProfileStatus {
  /** this copy of Vyse Music has a Google app to sign in through */
  available: boolean;
  /** Google's page is open in the browser */
  waiting: boolean;
  profile?: Profile;
  error?: string;
}

// ---- connected accounts: playlists brought over from Spotify, YouTube Music and Apple Music ----

export type AccountService = "spotify" | "youtube" | "apple";

export const ACCOUNT_SERVICES: AccountService[] = ["spotify", "youtube", "apple"];

export const ACCOUNT_NAMES: Record<AccountService, string> = {
  spotify: "Spotify",
  youtube: "YouTube Music",
  apple: "Apple Music",
};

export interface SyncedPlaylistInfo {
  remoteId: string;
  name: string;
  /** the service's liked songs, kept as a playlist of their own */
  liked: boolean;
  enabled: boolean;
  /** the playlist in Your Library that mirrors it, once it has synced */
  playlistId?: string;
  songs: number;
  /** songs that couldn't be found on YouTube Music */
  missing: number;
}

export interface AccountStatus {
  service: AccountService;
  connected: boolean;
  /** who is signed in, when the service says */
  name?: string;
  state: "idle" | "connecting" | "syncing" | "signed-out" | "error";
  /** while syncing: the playlist being read and how far along its songs are */
  progress?: { playlist: string; done: number; total: number; step: number; steps: number };
  /** while connecting through the browser: the code to enter there, and the page to enter it on */
  signIn?: { code: string; url: string };
  lastSync?: string;
  error?: string;
  playlists: SyncedPlaylistInfo[];
}

/** the Spotify app that Spotify sign-ins go through */
export interface SpotifyAppInfo {
  /** this copy of Vyse Music has one built in */
  builtIn: boolean;
  /** the Client ID of the person's own Spotify app, used instead of the built-in one */
  own: string | null;
  /** what to register as the redirect URI in a Spotify app */
  redirectUri: string;
}

export interface HistoryEntry {
  track: Track;
  playedAt: string;
  playedMs: number;
}

export interface SavedAlbum {
  album: AlbumSummary;
  savedAt: string;
}

/** an artist you follow; they show in Your Library and you hear about their new releases */
export interface SavedArtist {
  artist: ArtistSummary;
  savedAt: string;
}

export interface LibrarySnapshot {
  liked: LikedTrack[];
  playlists: Playlist[];
  history: HistoryEntry[];
  albums: SavedAlbum[];
  artists: SavedArtist[];
  /** the best part of each song you marked, newest first */
  moments: SongMoment[];
}

/** the part of a song you marked as its best (the drop, a verse): where it starts and ends, in seconds */
export interface SongMoment {
  track: Track;
  start: number;
  end: number;
  savedAt: string;
}

/** how short and how long a moment can be, in seconds */
export const MOMENT_MIN_S = 5;
export const MOMENT_MAX_S = 60;


// ---- importing music from other services ----

/** a song as another service describes it, before we know its YouTube Music match */
export interface SourceTrack {
  title: string;
  artists: string[];
  album?: string;
  durationMs?: number;
  /** a YouTube video id, when the source already knows it (YouTube links, Takeout) */
  videoId?: string;
  /** the id on the original service, e.g. spotify:track:… */
  externalId?: string;
  /** set when the source already gave us a full YouTube Music track */
  track?: Track;
}

export type ImportOrigin = "spotify" | "apple" | "youtube" | "csv" | "encore";

export type ImportItemStatus = "pending" | "matched" | "review" | "missing" | "accepted" | "skipped";

export interface MatchCandidate {
  track: Track;
  /** 0..1, how sure we are this is the same song */
  score: number;
}

export interface ImportItem {
  index: number;
  source: SourceTrack;
  status: ImportItemStatus;
  candidates: MatchCandidate[];
  /** the song that will be added, when it differs from the best candidate */
  chosen?: Track;
}

export type ImportDestination = { kind: "playlist"; name: string } | { kind: "liked" };

export type ImportJobStatus = "matching" | "review" | "done" | "cancelled";

export interface ImportJob {
  id: string;
  name: string;
  origin: ImportOrigin;
  destination: ImportDestination;
  status: ImportJobStatus;
  createdAt: string;
  total: number;
  counts: Record<ImportItemStatus, number>;
  note?: string;
  resultPlaylistId?: string;
}

export interface ImportJobDetails extends ImportJob {
  items: ImportItem[];
}

/** what we found inside a data export, before anything is saved */
export interface ExportSummary {
  token: string;
  origin: ImportOrigin;
  fileName: string;
  history?: { plays: number; songs: number; firstAt: string; lastAt: string; hasListeningTime: boolean };
  collections: { key: string; name: string; count: number; destination: ImportDestination }[];
  warnings: string[];
}

export interface ExportChoices {
  history: boolean;
  collections: string[];
}

export interface ExportResult {
  historyAdded: number;
  jobs: ImportJob[];
}

export interface HistorySource {
  origin: ImportOrigin;
  plays: number;
  firstAt: string;
  lastAt: string;
}

export interface TopSong {
  key: string;
  title: string;
  artist: string;
  plays: number;
  ms: number;
  /** a playable track, when we already know the YouTube Music match */
  track?: Track;
  source: SourceTrack;
}

/** a month you listened in, for Rewind */
export interface RewindMonth {
  year: number;
  /** 1 to 12 */
  month: number;
  ms: number;
  plays: number;
}

/** a month of your listening, or a whole year of it (the Wrap), told as a story */
export interface Rewind {
  year: number;
  /** 1 to 12, or 0 for the whole year: the Wrap */
  month: number;
  totals: { ms: number; plays: number; songs: number; artists: number; days: number };
  /** how long you listened the month before, or null when you didn't */
  previousMs: number | null;
  topSongs: TopSong[];
  /** each with the cover of their song you played most, when there is one */
  topArtists: { name: string; plays: number; ms: number; artwork?: string }[];
  /** the day you listened most, as a local date (2026-11-14) */
  bestDay: { date: string; ms: number } | null;
  /** plays at each hour of the day, 0 to 23, your time */
  hours: number[];
  /** songs you played for the first time ever this month, and the one you played most */
  discoveries: { count: number; top: TopSong | null };
  /** the moods YouTube Music says your top songs suit, biggest first, each with its share of those plays */
  moods: { id: MoodId; share: number }[];
  /** the Wrap only: how long you listened in each month, January first */
  months?: number[];
  /** the Wrap only: the most days in a row you listened, as local dates */
  streak?: { days: number; from: string; to: string } | null;
  /** the Wrap only: the first song you played that year, and when (an ISO time) */
  firstSong?: (TopSong & { at: string }) | null;
}

/** a month's highlights or a year's Wrap, made once and kept */
export interface HighlightSummary {
  /** "2026-11" for a month, "2026" for a year */
  period: string;
  year: number;
  /** 1 to 12, or 0 for a year's Wrap */
  month: number;
  ms: number;
  plays: number;
  /** when it was made, an ISO time */
  madeAt: string;
  /** false while the year is still being counted, on 31 December */
  final: boolean;
  /** opened, or put away from Home without opening */
  seen: boolean;
  /** the covers of its top songs, for the Home card */
  artwork: string[];
}

/** a picture offered to phones on the same network */
export interface PhoneShare {
  /** what the QR code holds */
  url: string;
  /** when it stops being offered, ms since 1970 */
  expiresAt: number;
}

export interface ListeningInsights {
  totals: { plays: number; ms: number; songs: number; artists: number; firstAt?: string; lastAt?: string };
  sources: HistorySource[];
  topSongs: TopSong[];
  topArtists: { name: string; plays: number; ms: number }[];
  years: { year: number; plays: number; ms: number }[];
}

// ---- local music files ----

export interface LocalScanState {
  folders: string[];
  scanning: boolean;
  found: number;
  processed: number;
  tracks: number;
  /** files we found but Chromium can't play (e.g. ALAC, WMA) */
  unsupported: number;
}

// ---- lyrics ----

export interface LyricLine {
  /** seconds from the start of the song */
  time: number;
  text: string;
}

export interface Lyrics {
  source: "lrclib" | "youtube" | "file";
  /** time-synced lines, when we have them */
  synced: LyricLine[] | null;
  plain: string | null;
  /**
   * how the lines got their times: as published for this very recording ("exact", the default); the
   * original song's, stretched to a slowed or sped-up edit's length ("stretched"); or tapped in by you ("mine")
   */
  timing?: LyricsTiming;
  /** who the words come from, when the source says (LyricFind, Musixmatch) */
  provider?: string;
  /** a stretched timing's original song */
  original?: { title: string; artist: string };
  /** a song with nothing to sing */
  instrumental?: boolean;
}

export type LyricsTiming = "exact" | "stretched" | "mine";

/** a word of a lyric line, marked when it's one of the words searched for */
export interface LyricWord {
  text: string;
  hit: boolean;
}

/** a song found by a line of its lyrics */
export interface LyricMatch {
  track: Track;
  /** the line or lines that hold the words searched */
  lines: LyricWord[][];
  /** the lines sung just before and after, for context */
  before: string | null;
  after: string | null;
  /** seconds into the song where the first of those lines is sung; null when the lyrics have no timing */
  time: number | null;
}

// ---- what's playing, shared with the mini player and Discord ----

export interface NowPlaying {
  track: Track | null;
  playing: boolean;
  /** seconds into the song when `at` was sampled */
  position: number;
  duration: number;
  liked: boolean;
  /** Date.now() when position was read */
  at: number;
  /** playback speed; 1 when missing */
  rate?: number;
  /** listening together in a Jam, hosting or as a guest */
  jam?: boolean;
}

export type PlayerCommand = { kind: "toggle" } | { kind: "next" } | { kind: "previous" } | { kind: "seek"; seconds: number } | { kind: "like" };

export interface DiscordStatus {
  state: "off" | "connecting" | "connected" | "not-running" | "error";
  message?: string;
}

/** where Vyse Music's own updates stand; "off" in builds that don't update themselves, like development */
export interface UpdateStatus {
  state: "off" | "idle" | "checking" | "downloading" | "ready" | "latest" | "error";
  /** the version that's running */
  current: string;
  /** the version being downloaded, or ready to install */
  version?: string;
  /** download progress, 0 to 100 */
  progress?: number;
  error?: string;
  /** installed from the Microsoft Store, which keeps it up to date */
  store?: boolean;
}

/** where the mini player opens: where it was last left, or a corner of the main screen */
export type MiniCorner = "remember" | "top-left" | "top-right" | "bottom-left" | "bottom-right";
export const MINI_CORNERS: MiniCorner[] = ["remember", "top-left", "top-right", "bottom-left", "bottom-right"];

export interface MiniConfig {
  showOnMinimize: boolean;
  /** float above other windows */
  alwaysOnTop: boolean;
  corner: MiniCorner;
}

export interface DiscordConfig {
  enabled: boolean;
  clientId: string;
  showWhenPaused: boolean;
}

// ---- the personal home feed ----

/** a playlist made for you: songs of one mood, or songs new to you */
export interface DailyMix {
  id: string;
  title: string;
  /** e.g. "Tum Hi Ho, Channa Mereya and 28 more" */
  description: string;
  artists: ArtistSummary[];
  tracks: Track[];
  mood?: MoodId;
}

/** your songs grouped by their mood, the biggest group first */
export interface LibraryMoods {
  groups: { mood: MoodId; tracks: Track[] }[];
  /** how many of your songs have been looked at so far, out of all of them */
  known: number;
  total: number;
}

export interface ReleaseItem {
  album: AlbumSummary;
  artist: ArtistSummary;
  /** when Vyse Music first noticed it */
  firstSeenAt: string;
  /** came out after Vyse Music started watching this artist */
  isNew: boolean;
}

export interface HomeFeed {
  day: string;
  builtAt: string;
  hasHistory: boolean;
  mixes: DailyMix[];
  newReleases: ReleaseItem[];
  topArtists: ArtistSummary[];
  /** what you've played most in the last month */
  onRepeat: Track[];
  /** favourites you haven't played in a long while */
  rediscover: Track[];
  /** mood mixes started today, newest first */
  moodMixes?: DailyMix[];
}

export interface FeedStatus {
  building: boolean;
  step?: string;
}

// ---- scrobbling ----

export type ScrobbleService = "lastfm" | "listenbrainz";

export interface ScrobbleServiceStatus {
  connected: boolean;
  user?: string;
  /** waiting for the user to approve Vyse Music in the browser */
  pending?: boolean;
  error?: string;
}

export interface ScrobbleStatus {
  lastfm: ScrobbleServiceStatus & { hasApiKey: boolean };
  listenbrainz: ScrobbleServiceStatus;
  queued: number;
}

export interface WindowState {
  maximized: boolean;
  fullScreen: boolean;
  focused: boolean;
  /** on screen, not hidden in the tray */
  visible: boolean;
  minimized: boolean;
  /** closed to the tray, or built unseen to play from it, until it's shown again (minimized isn't) */
  inTray: boolean;
}

/** everything the UI can ask the main process for, exposed as `window.encore` */
export interface EncoreApi {
  catalog: {
    search(query: string): Promise<SearchResults>;
    /** artists, albums or playlists only, more of them than the mixed results hold */
    searchKind(query: string, kind: SearchKind): Promise<SearchKindResults>;
    suggestions(query: string): Promise<SearchSuggestions>;
    album(id: string): Promise<AlbumDetails>;
    artist(id: string): Promise<ArtistDetails>;
    home(): Promise<HomeSection[]>;
    /** the next page of songs or videos for a search */
    searchMore(token: string): Promise<{ tracks: Track[]; more?: string }>;
    playlist(id: string): Promise<RemotePlaylistDetails>;
    radio(track: Track): Promise<Track[]>;
    /** how much louder than YouTube's target a YouTube song is, in dB; null when unknown */
    loudness(trackId: string): Promise<number | null>;
    /** the format a song plays in, or null when that can't be told */
    quality(trackId: string): Promise<StreamQuality | null>;
    /** resolves and caches the stream ahead of time so the next track starts instantly */
    prefetch(trackId: string): Promise<void>;
    /** why a song couldn't play, in plain words, or null when there's nothing to say; NO_CONNECTION, NEEDS_ACCOUNT and HELD_BACK would stop every other song too */
    problem(trackId: string): Promise<string | null>;
    /** whether YouTube answers at all, to know when the internet is back */
    reachable(): Promise<boolean>;
  };
  /** songs from Audius, at 320 kbps */
  audius: {
    search(query: string, offset?: number): Promise<{ tracks: Track[]; more: boolean }>;
    /** what's played most this week, of one genre or all of them */
    trending(genre?: string): Promise<Track[]>;
  };
  /** radio stations on the air */
  stations: {
    search(query: string): Promise<Station[]>;
    browse(kind: StationKind): Promise<Station[]>;
    /** the name of the country Windows is set to, for "Near you" */
    country(): Promise<string | null>;
    /** tunes in to a station ahead of time, for someone who's about to play it */
    warm(trackId: string): Promise<void>;
    /** the station that's on plays another song */
    onNow(listener: (now: StationNow) => void): () => void;
  };
  library: {
    get(): Promise<LibrarySnapshot>;
    onChange(listener: (snapshot: LibrarySnapshot) => void): () => void;
    setLiked(track: Track, liked: boolean): Promise<void>;
    createPlaylist(name: string, tracks?: Track[]): Promise<Playlist>;
    renamePlaylist(id: string, name: string): Promise<void>;
    deletePlaylist(id: string): Promise<void>;
    addToPlaylist(id: string, tracks: Track[]): Promise<number>;
    removeFromPlaylist(id: string, itemId: string): Promise<void>;
    reorderPlaylist(id: string, itemIds: string[]): Promise<void>;
    recordPlay(track: Track, playedMs: number): Promise<void>;
    clearHistory(): Promise<void>;
    setAlbumSaved(album: AlbumSummary, saved: boolean): Promise<void>;
    /** mark a song's best part; a song has one, so this replaces any it had */
    setMoment(track: Track, start: number, end: number): Promise<void>;
    removeMoment(trackId: string): Promise<void>;
  };
  imports: {
    /** read a Spotify, Apple Music or YouTube link and start matching it */
    fromLink(url: string): Promise<ImportJob>;
    /** open a file picker for a data export or CSV; null when cancelled */
    pickFile(): Promise<string | null>;
    /** the file system path of a dropped file */
    pathForFile(file: File): string;
    analyzeExport(path: string): Promise<ExportSummary>;
    applyExport(token: string, choices: ExportChoices): Promise<ExportResult>;
    list(): Promise<ImportJob[]>;
    get(id: string): Promise<ImportJobDetails>;
    onChange(listener: (jobs: ImportJob[]) => void): () => void;
    /** pick a song for an item, or null to leave it out */
    choose(jobId: string, index: number, track: Track | null): Promise<void>;
    acceptSuggestions(jobId: string): Promise<number>;
    finish(jobId: string): Promise<ImportJob>;
    remove(jobId: string): Promise<void>;
    /** find the YouTube Music version of one song right away */
    matchOne(source: SourceTrack): Promise<MatchCandidate[]>;
  };
  history: {
    insights(): Promise<ListeningInsights>;
    /** how long you listened each time you played a song, in ms, newest first */
    playsOf(trackId: string): Promise<number[]>;
    playlistFromTopSongs(limit: number): Promise<ImportJob>;
    removeImported(origin: ImportOrigin): Promise<void>;
  };
  local: {
    state(): Promise<LocalScanState>;
    onState(listener: (state: LocalScanState) => void): () => void;
    tracks(): Promise<Track[]>;
    addFolder(): Promise<LocalScanState>;
    removeFolder(path: string): Promise<LocalScanState>;
    rescan(): Promise<void>;
    showInFolder(trackId: string): Promise<void>;
  };
  lyrics: {
    get(track: Track): Promise<Lyrics | null>;
    /** keep the times you tapped in for the song's lines; they win over any timing found */
    saveMyTiming(track: Track, lines: LyricLine[]): Promise<Lyrics | null>;
    /** forget the times you tapped in, and go back to the ones found */
    clearMyTiming(track: Track): Promise<Lyrics | null>;
    /** songs whose lyrics hold a remembered line, best first; empty when the words don't read like one */
    search(query: string): Promise<LyricMatch[]>;
  };
  nowPlaying: {
    /** the main window shares what's playing */
    publish(state: NowPlaying): void;
    onUpdate(listener: (state: NowPlaying) => void): () => void;
    /** what's playing right now, for a window that just opened; null before anything plays */
    get(): Promise<NowPlaying | null>;
    /** the mini player asks the main window to do something */
    command(command: PlayerCommand): void;
    onCommand(listener: (command: PlayerCommand) => void): () => void;
  };
  mini: {
    open(): Promise<void>;
    close(): Promise<void>;
    /** close the mini player and bring the main window back */
    expand(): Promise<void>;
    configure(config: MiniConfig): Promise<void>;
    onVisible(listener: (visible: boolean) => void): () => void;
  };
  discord: {
    configure(config: DiscordConfig): Promise<void>;
    status(): Promise<DiscordStatus>;
    onStatus(listener: (status: DiscordStatus) => void): () => void;
  };
  feed: {
    /** the latest feed, possibly from earlier today; null before the first build */
    get(): Promise<HomeFeed | null>;
    refresh(): Promise<void>;
    /** look for new releases from your artists now, unless that was done in the last 10 minutes */
    checkReleases(): Promise<void>;
    onChange(listener: (feed: HomeFeed) => void): () => void;
    status(): Promise<FeedStatus>;
    onStatus(listener: (status: FeedStatus) => void): () => void;
    isFollowing(artistId: string): Promise<boolean>;
    follow(artist: ArtistSummary, on: boolean): Promise<void>;
    /** a release Vyse Music told you about was clicked in a notification */
    onOpenAlbum(listener: (albumId: string) => void): () => void;
    setNotifications(on: boolean): Promise<void>;
    /** today's mix for a mood from what you play, made now if there isn't one; `fresh` makes a different one */
    moodMix(mood: MoodId, fresh?: boolean): Promise<DailyMix>;
    /** your own songs by mood; they fill in as songs are looked at */
    libraryMoods(): Promise<LibraryMoods>;
    onLibraryMoods(listener: (moods: LibraryMoods) => void): () => void;
  };
  /** signing in to Vyse Music itself */
  profile: {
    get(): Promise<ProfileStatus>;
    onChange(listener: (status: ProfileStatus) => void): () => void;
    /** opens Google's sign-in in the browser; true once they're in */
    signIn(): Promise<boolean>;
    cancel(): Promise<void>;
    /** opens Google's page again */
    reopen(): Promise<void>;
    signOut(): Promise<void>;
  };
  accounts: {
    list(): Promise<AccountStatus[]>;
    onChange(listener: (accounts: AccountStatus[]) => void): () => void;
    /** opens the service's own sign-in page (in the browser for Spotify, a window for Apple Music), or for YouTube Music gives a link to show as a QR code; true once signed in */
    connect(service: AccountService): Promise<boolean>;
    /** stops waiting for a sign-in under way */
    cancelConnect(service: AccountService): Promise<void>;
    /** opens the sign-in page, or opens it again, in the browser */
    reopenSignIn(service: AccountService): Promise<void>;
    /** signs out; its playlists are removed, or kept as ordinary playlists */
    disconnect(service: AccountService, keepPlaylists: boolean): Promise<void>;
    sync(service: AccountService): Promise<void>;
    setPlaylistEnabled(service: AccountService, remoteId: string, enabled: boolean): Promise<void>;
    /** the Spotify app Spotify sign-ins go through */
    spotifyApp(): Promise<SpotifyAppInfo>;
    /** use your own Spotify app from the next sign-in on, or null to go back to the built-in one */
    setSpotifyApp(clientId: string | null): Promise<SpotifyAppInfo>;
  };
  scrobble: {
    status(): Promise<ScrobbleStatus>;
    onStatus(listener: (status: ScrobbleStatus) => void): () => void;
    /** a song was listened to long enough to count */
    played(track: Track, startedAt: number, listenedMs: number): void;
    connectListenBrainz(token: string): Promise<ScrobbleStatus>;
    /** saves the API key, then opens Last.fm in the browser to approve Vyse Music */
    connectLastfm(apiKey: string, secret: string): Promise<ScrobbleStatus>;
    disconnect(service: ScrobbleService): Promise<ScrobbleStatus>;
  };
  app: {
    openDataFolder(): Promise<void>;
    about(): Promise<AppAbout>;
    /** opens an email to whoever makes Vyse Music, ready to send; it's never sent from here */
    writeEmail(way: MailWay, subject: string, body: string): Promise<MailResult>;
    /** Windows' own sound settings, where the quality of the speakers or headphones is picked */
    openSoundSettings(): Promise<void>;
    /** whether Vyse Music opens when Windows starts, and whether this run was opened that way */
    startup(): Promise<StartupStatus>;
    setStartup(on: boolean): Promise<StartupStatus>;
    /** true when the window is now full screen */
    toggleFullScreen(): Promise<boolean>;
    /** backgroundPlay: closing the window while music plays keeps it going from the system tray; youtubeQuality is for the songs after this one */
    configure(config: { backgroundPlay: boolean; youtubeQuality: YouTubeQuality }): Promise<void>;
    /** the window frame, title bar buttons and native dialogs follow this */
    setTheme(theme: ThemeSetting): Promise<void>;
    /** the icon on the taskbar, in the tray and on the Start menu and desktop shortcuts */
    setIcon(icon: AppIconChoice): Promise<void>;
    /** asks for a picture and keeps a copy; resolves to its address, or null if none was picked */
    pickWallpaper(): Promise<string | null>;
    clearWallpaper(): Promise<void>;
    /** register shortcuts that work while Vyse Music is in the background; says which ones Windows accepted */
    setGlobalKeys(config: GlobalKeysConfig): Promise<Partial<Record<GlobalCommand, GlobalKeyState>>>;
    /** while true, the global shortcuts let their keys through, so a new one can be recorded */
    pauseGlobalKeys(paused: boolean): Promise<Partial<Record<GlobalCommand, GlobalKeyState>>>;
    onGlobalCommand(listener: (command: GlobalCommand) => void): () => void;
  };
  highlights: {
    /** every month's highlights and year's Wrap made so far, newest first */
    list(): Promise<HighlightSummary[]>;
    /** one of them to show, marked seen; a Wrap still being counted comes up to date first */
    open(period: string): Promise<Rewind>;
    /** put it away from Home without opening it */
    seen(period: string): Promise<void>;
    /** a notification when highlights are ready */
    setNotifications(on: boolean): Promise<void>;
    onChange(listener: (list: HighlightSummary[]) => void): () => void;
    /** a highlights notification was clicked: show that story */
    onShow(listener: (period: string) => void): () => void;
  };
  share: {
    /** offer a PNG to phones on the same Wi-Fi for a few minutes, through a QR code */
    toPhone(png: Uint8Array, title: string): Promise<PhoneShare>;
    stopPhone(): Promise<void>;
    /** a phone opened the picture */
    onPhoneOpened(listener: () => void): () => void;
    copyImage(png: Uint8Array): Promise<void>;
    /** save a PNG where the user picks; the path, or null when cancelled */
    saveImage(png: Uint8Array, name: string): Promise<string | null>;
    /** show the picture saved last in its folder */
    showSaved(): Promise<void>;
  };
  updates: {
    status(): Promise<UpdateStatus>;
    onStatus(listener: (status: UpdateStatus) => void): () => void;
    /** look for a new version now */
    check(): Promise<UpdateStatus>;
    /** restart into the version that was downloaded */
    install(): Promise<void>;
  };
  window: {
    getState(): Promise<WindowState>;
    onState(listener: (state: WindowState) => void): () => void;
    /** let go of memory the page no longer uses (images it showed, caches), once it has put most of itself away */
    trimMemory(): void;
  };
}

export const MEDIA_SCHEME = "encore-media";

export type ThemeSetting = "dark" | "light" | "system";

/** the app icon: the white tile the program comes with, or the black one */
export type AppIconChoice = "white" | "black";
export const APP_ICONS: AppIconChoice[] = ["white", "black"];

/**
 * the URL the audio element plays; the main process proxies it to the real stream. `failures` is how often this song
 * has failed to load: Chromium remembers a URL that failed and doesn't ask for it again, so each try needs its own.
 * `quality` is part of a YouTube song's address, so every piece of it comes from the same file
 */
export function mediaUrl(track: Pick<Track, "source" | "sourceId">, attempt = 0, failures = 0, quality: YouTubeQuality = "best"): string {
  const query = [track.source === "youtube" && quality !== "best" && `q=${quality}`, attempt > 0 && `fresh=${attempt}`, failures > 0 && `try=${failures}`].filter(Boolean).join("&");
  return `${MEDIA_SCHEME}://${track.source}/${encodeURIComponent(track.sourceId)}${query && `?${query}`}`;
}

export function trackId(source: TrackSource, sourceId: string): string {
  return `${source}:${sourceId}`;
}
