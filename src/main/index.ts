import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { release } from "node:os";
import type { DatabaseSync } from "node:sqlite";
import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, net, Notification, powerMonitor, session, shell, type IpcMainInvokeEvent } from "electron";
import type {
  AlbumSummary,
  ArtistSummary,
  DiscordConfig,
  ExportChoices,
  HighlightSummary,
  ImportOrigin,
  NowPlaying,
  PlayerCommand,
  ProfileStatus,
  ReleaseItem,
  Rewind,
  ScrobbleService,
  SourceTrack,
  Track,
  WindowState,
} from "@shared/types";
import { ACCOUNT_SERVICES, isLive, MINI_CORNERS, MOMENT_MAX_S, MOMENT_MIN_S, type AccountService, type MiniConfig, type MiniCorner, type SpotifyAppInfo } from "@shared/types";
import { IPC } from "@shared/ipc";
import { windowsName } from "@shared/about";
import { LONGEST_MESSAGE, mailTo, type MailResult } from "@shared/feedback";
import { isMoodId } from "@shared/moods";
import { AUDIUS_GENRES, isStationKind } from "@shared/sources";
import { shouldScrobble } from "@shared/scrobbleRules";
import { AppleProvider } from "./accounts/apple";
import { GoogleSignIn } from "./accounts/google";
import { GoogleLogin, isGoogleClientId } from "./accounts/googleLogin";
import type { AccountAuth, AccountProvider } from "./accounts/provider";
import { SpotifyProvider } from "./accounts/spotify";
import { isClientId, SPOTIFY_REDIRECT, SpotifySignIn } from "./accounts/spotifyAuth";
import { standinAccounts } from "./accounts/standin";
import { AccountSync } from "./accounts/sync";
import { AccountWeb } from "./accounts/web";
import { YouTubeProvider } from "./accounts/youtube";
import { Appearance, WALLPAPER_TYPES } from "./appearance";
import { GlobalKeys } from "./globalKeys";
import { Thumbar } from "./thumbar";
import { openDatabase } from "./db";
import { getSetting, setSetting } from "./settings";
import { keepAwake } from "./awake";
import { AT_LOGIN_ARG, openedAtLogin, setStartWithWindows, startupStatus } from "./startup";
import { BackgroundTray } from "./tray";
import { DiscordRpc } from "./discord/rpc";
import { buildActivity, presenceKey } from "./discord/presence";
import { FeedService } from "./feed/service";
import { Highlights, parsePeriod } from "./history/highlights";
import { ListeningHistory } from "./history/history";
import { PhoneShareServer } from "./share/phone";
import { ImportManager } from "./imports/manager";
import { readSpotify } from "./imports/links";
import { ImportService } from "./imports/service";
import { Library } from "./library/library";
import { fileQuality, LocalLibrary } from "./local/local";
import { findByLyrics } from "./lyrics/find";
import { cleanLines, editOf, LyricsService } from "./lyrics/lyrics";
import { MiniPlayer } from "./mini/mini";
import { Matcher } from "./matching/matcher";
import { classify } from "./matching/score";
import { handleMediaProtocol, registerMediaScheme } from "./media-protocol";
import { Audius, AUDIUS_ARTIST, isAudiusId } from "./sources/audius";
import { countryName, isStationId, Stations } from "./sources/stations";
import { Lastfm, ListenBrainz } from "./scrobble/clients";
import { Scrobbler } from "./scrobble/scrobbler";
import { keepTestsUnseen } from "./unseen";
import { LibraryMoodsService } from "./moods/libraryMoods";
import { SongMoods } from "./moods/songMoods";
import { Updater } from "./updates/updater";
import { electronVault } from "./scrobble/vault";
import { album, artist, home, moodPlaylists, moodRadio, playlist, radio, remotePlaylist, search, searchArtists, searchKind, searchMore, searchSongs, searchVideos, songTags, suggestions, trackById } from "./youtube/catalog";
import { youtubeLyrics } from "./youtube/timedLyrics";
import { configureYouTube, createYouTube } from "./youtube/client";
import { usePremiumAccount } from "./youtube/premium";
import { problemWith, resolveAudio, setYouTubeQuality } from "./youtube/streams";
import icon from "../../resources/icon.png?asset";
import iconBlack from "../../resources/icon-black.png?asset";

registerMediaScheme();

// automated tests run against a throwaway profile
if (process.env.ENCORE_USER_DATA) app.setPath("userData", process.env.ENCORE_USER_DATA);
// Vyse Music used to be called Encore: keep using the library, history and settings saved under the old name
else if (existsSync(join(app.getPath("appData"), "Encore"))) app.setPath("userData", join(app.getPath("appData"), "Encore"));

if (!app.requestSingleInstanceLock()) {
  app.quit();
}
keepTestsUnseen();

let mainWindow: BrowserWindow | null = null;
/** the picture saved last, the one "Show in folder" opens */
let lastSavedPicture: string | null = null;
/** highlights are made in the background, so they can wait longer for the moods */
const HIGHLIGHT_MOODS_WAIT_MS = 20_000;
/** the time now; ENCORE_CLOCK sets a test clock that starts at that time and runs on from there */
const clockStart = process.env.ENCORE_CLOCK ? Date.parse(process.env.ENCORE_CLOCK) : NaN;
const processStart = Date.now();
const now = () => (Number.isFinite(clockStart) ? new Date(clockStart + (Date.now() - processStart)) : new Date());
let highlights: Highlights;
let highlightsTimer: ReturnType<typeof setTimeout> | null = null;
/** highlights notifications still on screen or in the notification centre, kept so their clicks still arrive */
const liveNotifications = new Set<Notification>();
const phoneShare = new PhoneShareServer({
  opened: () => mainWindow?.webContents.send(IPC.sharePhoneOpened),
  // tests serve on this computer only (a home-network address would ask the firewall)
  address: process.env.ENCORE_SHARE_ADDRESS ? () => process.env.ENCORE_SHARE_ADDRESS! : undefined,
});
let db: DatabaseSync;
let library: Library;
let matcher: Matcher;
let imports: ImportManager;
let importService: ImportService;
let history: ListeningHistory;
let local: LocalLibrary;
let lyrics: LyricsService;
let mini: MiniPlayer;
let feed: FeedService;
let songMoods: SongMoods;
let libraryMoods: LibraryMoodsService;
let scrobbler: Scrobbler;
let updates: Updater;
let appearance: Appearance;
let accounts: AccountSync;
let login: GoogleLogin;
let accountWeb: AccountWeb | null = null;
const audius = new Audius();
const stations = new Stations((now) => mainWindow?.webContents.send(IPC.stationNow, now));
const discord = new DiscordRpc();
let discordShowWhenPaused = false;
let nowPlaying: NowPlaying | null = null;
let thumbar: Thumbar | null = null;
// closing the window while music plays hides it to the tray instead of quitting
let backgroundPlay = true;
let quitting = false;
const tray = new BackgroundTray({
  icon,
  show: () => showMainWindow(),
  // Play from the tray before the window was ever opened: it's built, unseen, and plays
  command: (command) => sendToWindow(IPC.playerCommandForward, command),
  quit: () => app.quit(),
});
/** the page in the main window has started (it said what's playing); until then sends wait in line */
let rendererReady = false;
let waitingSends: (() => void)[] = [];
let lastPresence = "";
let nowPlayingSentFor = "";

const ORIGINS: ImportOrigin[] = ["spotify", "apple", "youtube", "csv", "encore"];

/** windows closed to the tray, or built unseen to play from it, until they're shown again (not minimized ones) */
const inTray = new WeakSet<BrowserWindow>();

function windowState(win: BrowserWindow): WindowState {
  return { maximized: win.isMaximized(), fullScreen: win.isFullScreen(), focused: win.isFocused(), visible: win.isVisible(), minimized: win.isMinimized(), inTray: inTray.has(win) };
}

/** the renderer, at a given view ("" for the main app, "mini" for the mini player) */
function loadRenderer(win: BrowserWindow, view = ""): void {
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(view ? `${process.env.ELECTRON_RENDERER_URL}#${view}` : process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(join(import.meta.dirname, "../renderer/index.html"), view ? { hash: view } : undefined);
}

function updatePresence(force = false): void {
  if (!nowPlaying) return;
  const key = `${presenceKey(nowPlaying)}|${discordShowWhenPaused}`;
  if (!force && key === lastPresence) return;
  lastPresence = key;
  discord.setActivity(buildActivity(nowPlaying, { showWhenPaused: discordShowWhenPaused }));
}

// mini and show are handled here; the rest are player actions for the main window
const globalKeys = new GlobalKeys((command) => {
  if (command === "show") return showMainWindow();
  if (command === "mini") {
    if (!mainWindow) openWindow(false);
    return mini.visible ? mini.close() : mini.open();
  }
  sendToWindow(IPC.appGlobalCommand, command);
});

/**
 * Send to the main window's page, once it has started; with no window yet (Vyse Music was opened by
 * Windows at sign-in and waits in the tray without one), it's built unseen first. Building the window only
 * when it's needed keeps a Vyse Music that sits in the tray at about a quarter of the memory.
 */
function sendToWindow(channel: string, value?: unknown): void {
  if (!mainWindow) openWindow(false);
  const send = () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, value);
  };
  if (rendererReady) send();
  else waitingSends.push(send);
}

/**
 * Bring the main window to the front. Only for something the person did to get here: opening the app, or clicking its
 * tray icon, its mini player or a notification. Anything that ends by itself uses `callFor` instead
 */
function showMainWindow(): void {
  if (!mainWindow) {
    openWindow(true);
    tray.hide();
    updates?.checkIfStale();
    void feed?.checkReleasesOnOpen();
    accounts?.syncIfStale();
    void highlights?.check();
    return;
  }
  // opening it again from the tray or the Start menu counts as opening the app
  if (!mainWindow.isVisible() || mainWindow.isMinimized()) {
    updates?.checkIfStale();
    void feed?.checkReleasesOnOpen();
    accounts?.syncIfStale();
    void highlights?.check();
  }
  tray.hide();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

/** something they started here is done: the taskbar button glows, and what they're doing now stays in front */
function callFor(win: BrowserWindow | null): void {
  if (!win || !win.isVisible() || win.isFocused()) return;
  win.flashFrame(true);
  win.once("focus", () => win.flashFrame(false));
}

function notifyReleases(releases: ReleaseItem[]): void {
  if (!Notification.isSupported() || releases.length === 0) return;
  const [first] = releases;
  const artists = [...new Set(releases.map((r) => r.artist.name))];
  const notification = new Notification({
    title: releases.length === 1 ? `New from ${first.artist.name}` : `${releases.length} new releases`,
    body:
      releases.length === 1
        ? `${first.album.title}${first.album.kind ? ` \u00b7 ${first.album.kind}` : ""}`
        : `From ${artists.slice(0, 3).join(", ")}${artists.length > 3 ? " and more" : ""}`,
    icon: appearance.iconPath,
    silent: false,
  });
  notification.on("click", () => {
    showMainWindow();
    // one release opens its page; several open the home page where they're listed
    sendToWindow(IPC.feedOpenAlbum, releases.length === 1 ? first.album.id : "");
  });
  notification.show();
}

/** a month's highlights or the year's Wrap, from history, with the moods YouTube Music gives its top songs */
async function makeHighlight(year: number, month: number): Promise<Rewind> {
  const { moodSongs, ...story } = month === 0 ? history.wrap(year) : history.rewind(year, month);
  const moods = await Promise.race([feed.moodsOf(moodSongs).catch(() => []), new Promise<[]>((resolve) => setTimeout(() => resolve([]), HIGHLIGHT_MOODS_WAIT_MS))]);
  return { ...story, moods };
}

function notifyHighlight(highlight: HighlightSummary, story: Rewind): void {
  if (!Notification.isSupported() || getSetting(db, "notifications.highlights") === "off") return;
  const minutes = Math.round(story.totals.ms / 60_000).toLocaleString();
  const song = story.topSongs[0];
  const month = highlight.month ? new Date(highlight.year, highlight.month - 1, 1).toLocaleString(undefined, { month: "long" }) : "";
  const notification = new Notification({
    title: highlight.month ? `Your ${month} highlights are ready` : `Your ${highlight.year} Wrap is here`,
    body: song ? `${minutes} minutes of music, and your song of the ${highlight.month ? "month" : "year"}: ${song.title}` : `${minutes} minutes of music`,
    icon: appearance.iconPath,
  });
  notification.on("click", () => {
    showMainWindow();
    sendToWindow(IPC.highlightsShow, highlight.period);
    liveNotifications.delete(notification);
  });
  notification.on("close", () => liveNotifications.delete(notification));
  liveNotifications.add(notification);
  notification.show();
}

/** look for highlights that are due now and again just after each midnight (sleep can stretch a timer, so waking looks too) */
function scheduleHighlights(): void {
  if (highlightsTimer) clearTimeout(highlightsTimer);
  const at = now();
  const next = new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1, 0, 0, 30);
  highlightsTimer = setTimeout(() => {
    void highlights.check();
    scheduleHighlights();
  }, next.getTime() - at.getTime());
}

/** the page crashed in the middle of a song: it plays on when it's back, whatever the setting for a fresh start says */
let playedWhenCrashed = false;

function createWindow(show: boolean): BrowserWindow {
  const win = new BrowserWindow({
    title: "Vyse Music",
    icon: appearance.iconPath,
    width: 1320,
    height: 840,
    minWidth: 960,
    minHeight: 620,
    show: false,
    backgroundColor: appearance.backgroundColor,
    titleBarStyle: "hidden",
    // native Windows caption buttons (with snap layouts) drawn over our UI
    titleBarOverlay: appearance.titleBarOverlay,
    webPreferences: {
      preload: join(import.meta.dirname, "../preload/index.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // keep playback logic running while minimized
      backgroundThrottling: false,
      // songs resume and move on by themselves, without a click first
      autoplayPolicy: "no-user-gesture-required",
    },
  });

  if (show) win.once("ready-to-show", () => win.show());
  else inTray.add(win);
  // before the state is sent on these
  win.on("hide", () => inTray.add(win));
  win.on("show", () => inTray.delete(win));

  win.on("close", (event) => {
    if (quitting || !backgroundPlay || !nowPlaying?.playing) return;
    event.preventDefault();
    win.hide();
    tray.show();
    tray.update(nowPlaying);
    // say where it went, the first time only
    if (getSetting(db, "background.explained") !== "yes" && Notification.isSupported()) {
      setSetting(db, "background.explained", "yes");
      new Notification({
        title: "Vyse Music is still playing",
        body: "It's in the system tray by the clock. Click it to come back, or right-click it to quit. You can turn this off in Settings.",
        icon: appearance.iconPath,
      }).show();
    }
  });

  const sendState = () => {
    if (!win.isDestroyed()) win.webContents.send(IPC.windowState, windowState(win));
  };
  for (const event of ["maximize", "unmaximize", "minimize", "restore", "focus", "blur", "enter-full-screen", "leave-full-screen", "show", "hide"] as const) {
    win.on(event as "maximize", sendState);
  }

  // links open in the real browser; the app window never navigates away
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (url !== win.webContents.getURL()) event.preventDefault();
  });

  // a page that crashed (out of memory, a graphics driver fault) comes back instead of leaving a blank
  // window; the song and queue pick up as after a restart. Not again within a minute, so it can't loop
  let lastCrash = 0;
  win.webContents.on("render-process-gone", (_event, details) => {
    if (details.reason === "clean-exit" || win.isDestroyed() || Date.now() - lastCrash < 60_000) return;
    lastCrash = Date.now();
    playedWhenCrashed = !!nowPlaying?.playing;
    // sends wait again until the page is back
    rendererReady = false;
    loadRenderer(win);
  });

  loadRenderer(win);
  return win;
}

/** how long after the window is hidden to ask Chromium for memory back: the page has put itself away by then */
const RELIEVE_AFTER_MS = 9000;
let relieveTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * A while after the window was hidden (closed to the tray while music plays, or built unseen to play from it),
 * tell its page what Windows would when memory runs short: Chromium then gives back the caches and the
 * graphics memory the page no longer needs. Measured: about 85 MB less on top of the page putting itself away.
 */
function relieveMemorySoon(win: BrowserWindow): void {
  clearTimeout(relieveTimer);
  relieveTimer = setTimeout(async () => {
    if (win.isDestroyed() || win.isVisible()) return;
    const dbg = win.webContents.debugger;
    try {
      if (!dbg.isAttached()) dbg.attach("1.3");
      await dbg.sendCommand("Memory.simulatePressureNotification", { level: "critical" });
      await dbg.sendCommand("HeapProfiler.collectGarbage");
    } catch {
      // the developer tools have the debugger: nothing to give back this time
    } finally {
      try {
        dbg.detach();
      } catch {
        // wasn't attached
      }
    }
  }, RELIEVE_AFTER_MS);
}

/** the main window, built now if there isn't one yet (shown, or unseen to play from the tray) */
function openWindow(show: boolean): BrowserWindow {
  if (mainWindow) return mainWindow;
  rendererReady = false;
  const win = createWindow(show);
  mainWindow = win;
  thumbar = new Thumbar(win, (command) => mainWindow?.webContents.send(IPC.playerCommandForward, command));
  mini.follow(win);
  win.on("hide", () => relieveMemorySoon(win));
  if (!show) win.webContents.once("did-finish-load", () => relieveMemorySoon(win));
  win.on("closed", () => {
    mainWindow = null;
    keepAwake(false);
    thumbar = null;
    rendererReady = false;
    waitingSends = [];
    // the mini player can't play anything on its own
    mini.destroy();
    // nor can the hidden windows accounts use; they'd keep the app from quitting
    accounts.dispose();
    accountWeb?.dispose();
  });
  return win;
}

/** only our own windows may call into the main process; most calls only from the main one */
function handle<Args extends unknown[], R>(channel: string, fn: (...args: Args) => R | Promise<R>, options: { fromMini?: boolean } = {}): void {
  ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
    const fromMain = !!mainWindow && event.sender === mainWindow.webContents;
    const fromMini = !!options.fromMini && !!mini && mini.owns(event.sender);
    if (!fromMain && !fromMini) throw new Error("Unknown sender");
    return fn(...(args as Args));
  });
}

const COMMANDS = new Set<PlayerCommand["kind"]>(["toggle", "next", "previous", "seek", "like"]);

function registerPlayerSync(): void {
  // the main window says what's playing; the mini player and Discord follow
  ipcMain.on(IPC.nowPlayingPublish, (event, state: NowPlaying) => {
    if (!mainWindow || event.sender !== mainWindow.webContents || !state || typeof state !== "object") return;
    // the page is up: whatever was waiting for it goes now
    if (!rendererReady) {
      rendererReady = true;
      const waiting = waitingSends;
      waitingSends = [];
      for (const send of waiting) send();
    }
    // the last song, for the tray when Windows opens Vyse Music at sign-in without its window
    if (state.track?.id !== nowPlaying?.track?.id) setSetting(db, "player.last", state.track ? JSON.stringify(state.track) : null);
    nowPlaying = state;
    keepAwake(state.playing);
    tray.update(state);
    thumbar?.update(state);
    mini.hasTrack = !!state.track;
    mini.send(IPC.nowPlayingUpdate, state);
    updatePresence();
    // tell the scrobbling services once per song, when it starts playing
    if (!state.track) nowPlayingSentFor = "";
    else if (state.playing && isTrack(state.track) && !isLive(state.track) && nowPlayingSentFor !== state.track.id) {
      nowPlayingSentFor = state.track.id;
      scrobbler.nowPlaying(state.track);
    }
  });
  // a song was heard long enough to count
  ipcMain.on(IPC.scrobblePlayed, (event, track: unknown, startedAt: unknown, listenedMs: unknown) => {
    if (!mainWindow || event.sender !== mainWindow.webContents || !isTrack(track) || isLive(track)) return;
    if (typeof startedAt !== "number" || typeof listenedMs !== "number") return;
    // the services only take listens from the last two weeks, and none from the future
    if (startedAt > Date.now() + 60_000 || startedAt < Date.now() - 14 * 86_400_000) return;
    if (!shouldScrobble(track.durationMs ?? 0, listenedMs)) return;
    scrobbler.played(track, startedAt);
  });
  // the mini player's buttons go back to the main window, which owns the audio
  ipcMain.on(IPC.playerCommand, (event, command: PlayerCommand) => {
    if (!mini.owns(event.sender) || !command || !COMMANDS.has(command.kind)) return;
    if (command.kind === "seek" && typeof command.seconds !== "number") return;
    mainWindow?.webContents.send(IPC.playerCommandForward, command);
  });
}

function isTrack(value: unknown): value is Track {
  const t = value as Track;
  if (!t || typeof t.id !== "string" || typeof t.sourceId !== "string" || typeof t.title !== "string") return false;
  if (t.source === "youtube") return /^[\w-]{11}$/.test(t.sourceId);
  if (t.source === "audius") return isAudiusId(t.sourceId);
  if (t.source === "station") return isStationId(t.sourceId);
  return t.source === "local" && /^[a-f0-9]{40}$/.test(t.sourceId);
}

/** a song that can be liked, listed and counted; a radio station isn't one */
const isSong = (value: unknown): value is Track => isTrack(value) && !isLive(value);

/** "youtube:abc" as its source and the id there */
function trackParts(value: unknown): [source: string, id: string] {
  const id = stringArg(value, "track id");
  const at = id.indexOf(":");
  return [id.slice(0, Math.max(0, at)), id.slice(at + 1)];
}

/** the country Windows is set to, as two letters */
function countryCode(): string | null {
  const code = app.getLocaleCountryCode() || (/[-_]([A-Z]{2})\b/.exec(app.getLocale())?.[1] ?? "");
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

function isSourceTrack(value: unknown): value is SourceTrack {
  const s = value as SourceTrack;
  return !!s && typeof s.title === "string" && Array.isArray(s.artists) && s.artists.every((a) => typeof a === "string");
}

/** radio needs a YouTube Music song; a local file is looked up first, and Audius knows its own songs */
async function radioFor(track: Track): Promise<Track[]> {
  if (track.source === "youtube") return radio(track);
  if (track.source === "audius") return audius.similar(track);
  if (isLive(track)) return [];
  const source: SourceTrack = { title: track.title, artists: track.artists.map((a) => a.name), durationMs: track.durationMs };
  const [best] = await matcher.candidates(source);
  if (!best || classify(source, best) === "missing") return [];
  return [best.track, ...(await radio(best.track))];
}

function tracksArg(value: unknown): Track[] {
  if (!Array.isArray(value) || !value.every(isTrack)) throw new Error("Expected a list of tracks");
  return value.filter(isSong);
}

function stringArg(value: unknown, name: string): string {
  if (typeof value !== "string") throw new Error(`Expected ${name} to be text`);
  return value;
}

function serviceArg(value: unknown): AccountService {
  if (!ACCOUNT_SERVICES.includes(value as AccountService)) throw new Error("Unknown service");
  return value as AccountService;
}

// Vyse Music's own Spotify app, built into releases from .env.local (never committed); someone can use their own app instead
const BUILT_IN_SPOTIFY = (import.meta.env.MAIN_VITE_SPOTIFY_CLIENT_ID ?? "").trim();
const SPOTIFY_APP_KEY = "accounts.spotify.clientId";

function spotifyApp(): SpotifyAppInfo {
  // stand-in accounts for tests sign in without one
  const builtIn = isClientId(BUILT_IN_SPOTIFY) || !!process.env.ENCORE_ACCOUNTS_STANDIN;
  return { builtIn, own: getSetting(db, SPOTIFY_APP_KEY), redirectUri: SPOTIFY_REDIRECT };
}

function setSpotifyApp(value: unknown): SpotifyAppInfo {
  const clientId = typeof value === "string" ? value.trim() : null;
  if (clientId !== null && !isClientId(clientId)) throw new Error("A Spotify Client ID is 32 letters and numbers");
  setSetting(db, SPOTIFY_APP_KEY, clientId ? clientId.toLowerCase() : null);
  return spotifyApp();
}

// Vyse Music's own Google app, built into releases the same way
const GOOGLE_APP = (process.env.ENCORE_GOOGLE_CLIENT_ID ?? import.meta.env.MAIN_VITE_GOOGLE_CLIENT_ID ?? "").trim();
const GOOGLE_APP_SECRET = (import.meta.env.MAIN_VITE_GOOGLE_CLIENT_SECRET ?? "").trim();

function createLogin(onChange: (status: ProfileStatus) => void): GoogleLogin {
  return new GoogleLogin({
    store: {
      get: () => {
        const saved = getSetting(db, "profile");
        return saved ? electronVault.decrypt(saved) : null;
      },
      set: (value) => setSetting(db, "profile", value === null ? null : electronVault.encrypt(value)),
    },
    clientId: isGoogleClientId(GOOGLE_APP) ? GOOGLE_APP : null,
    clientSecret: GOOGLE_APP_SECRET || undefined,
    openPage: (url) => {
      if (!process.env.ENCORE_NO_BROWSER) void shell.openExternal(url);
    },
    onChange,
    // the way the window's own pages go, which is how the browser goes too, then Node's
    ways: [(url, init) => net.fetch(String(url), { ...init, credentials: "omit" }), fetch],
    pageUrl: process.env.ENCORE_GOOGLE_PAGE_URL,
    tokenUrl: process.env.ENCORE_GOOGLE_TOKEN_URL,
  });
}

/** the real sign-ins and readers, or the stand-ins automated tests use */
function accountConnections(): { providers: Record<AccountService, AccountProvider>; auth: Record<AccountService, AccountAuth> } {
  if (process.env.ENCORE_ACCOUNTS_STANDIN) return standinAccounts(process.env.ENCORE_ACCOUNTS_STANDIN);
  const web = new AccountWeb({ parent: () => mainWindow, icon: () => appearance.iconPath });
  accountWeb = web;
  // Spotify used to sign in inside a window of Vyse Music's own; nothing from that sign-in is kept
  if (!getSetting(db, "accounts.spotify.windowCleared")) {
    void session
      .fromPartition("persist:account-spotify")
      .clearStorageData()
      .then(() => setSetting(db, "accounts.spotify.windowCleared", "1"))
      .catch(() => undefined);
  }
  const spotify = new SpotifySignIn({
    store: {
      get: () => {
        const saved = getSetting(db, "accounts.spotify.signIn");
        return saved ? electronVault.decrypt(saved) : null;
      },
      set: (value) => setSetting(db, "accounts.spotify.signIn", value === null ? null : electronVault.encrypt(value)),
    },
    clientId: () => {
      const chosen = spotifyApp();
      return chosen.own ?? (chosen.builtIn ? BUILT_IN_SPOTIFY : null);
    },
    // Spotify's page opens in the person's own browser, where they may be signed in to Spotify already
    openPage: (url) => {
      if (!process.env.ENCORE_NO_BROWSER) void shell.openExternal(url);
    },
    accountsUrl: process.env.ENCORE_SPOTIFY_ACCOUNTS_URL,
  });
  const google = new GoogleSignIn({
    // kept encrypted, like the scrobbling keys
    store: {
      get: () => {
        const saved = getSetting(db, "accounts.youtube.signIn");
        return saved ? electronVault.decrypt(saved) : null;
      },
      set: (value) => setSetting(db, "accounts.youtube.signIn", value === null ? null : electronVault.encrypt(value)),
    },
    // for someone who'd rather not use their phone: Google's page in their own browser, with the code filled in (and on the clipboard, should the page ask for it)
    openPage: ({ code, url }) => {
      if (process.env.ENCORE_NO_BROWSER) return;
      clipboard.writeText(code);
      void shell.openExternal(url);
    },
    create: createYouTube,
  });
  // a connected YouTube Music account with Premium streams at 256 kbps
  usePremiumAccount(google.client, () => google.connected);
  return {
    providers: {
      spotify: new SpotifyProvider(spotify.api, (id) => readSpotify({ service: "spotify", kind: "playlist", id }), fetch, process.env.ENCORE_SPOTIFY_API_URL),
      youtube: new YouTubeProvider(google.client),
      apple: new AppleProvider(web.apiAuth("apple")),
    },
    auth: { spotify, youtube: google, apple: web.auth("apple") },
  };
}

function artistArg(value: unknown): ArtistSummary {
  const a = value as ArtistSummary;
  if (!a || typeof a.id !== "string" || !/^[\w-]{1,64}$/.test(a.id) || typeof a.name !== "string") throw new Error("Expected an artist");
  return { id: a.id, name: a.name.slice(0, 200), artwork: typeof a.artwork === "string" ? a.artwork : undefined };
}

function albumArg(value: unknown): AlbumSummary {
  const a = value as AlbumSummary;
  if (!a || typeof a.id !== "string" || !/^[\w:.-]{1,128}$/.test(a.id) || typeof a.title !== "string") throw new Error("Expected an album");
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : undefined);
  const artists = Array.isArray(a.artists)
    ? a.artists
        .filter((x) => x && typeof x.name === "string")
        .slice(0, 20)
        .map((x) => ({ name: x.name.slice(0, 200), ...(typeof x.id === "string" ? { id: x.id.slice(0, 64) } : {}) }))
    : [];
  return { id: a.id, title: a.title.slice(0, 300), artists, year: text(a.year, 10), kind: text(a.kind, 40), artwork: text(a.artwork, 2000) };
}

const SCROBBLE_SERVICES: ScrobbleService[] = ["lastfm", "listenbrainz"];

function registerIpc(): void {
  handle(IPC.search, (query: unknown) => search(stringArg(query, "query").slice(0, 200)));
  handle(IPC.searchKind, (query: unknown, kind: unknown) => {
    if (kind !== "artists" && kind !== "albums" && kind !== "playlists") throw new Error("Unknown kind of search");
    return searchKind(stringArg(query, "query").slice(0, 200), kind);
  });
  handle(IPC.suggestions, (query: unknown) => suggestions(stringArg(query, "query").slice(0, 200)));
  handle(IPC.album, (id: unknown) => album(stringArg(id, "album id")));
  handle(IPC.searchMore, (token: unknown) => searchMore(stringArg(token, "search token")));
  handle(IPC.remotePlaylist, (id: unknown) => {
    const value = stringArg(id, "playlist id");
    if (!/^[\w-]{1,128}$/.test(value)) throw new Error("Expected a playlist id");
    return remotePlaylist(value);
  });
  handle(IPC.artist, (value: unknown) => {
    const id = stringArg(value, "artist id");
    if (!id.startsWith(AUDIUS_ARTIST)) return artist(id);
    const theirs = id.slice(AUDIUS_ARTIST.length);
    if (!isAudiusId(theirs)) throw new Error("Expected an artist id");
    return audius.artist(theirs);
  });
  handle(IPC.home, () => home());
  handle(IPC.radio, (track: unknown) => {
    if (!isTrack(track)) throw new Error("Expected a track");
    return radioFor(track);
  });
  handle(IPC.loudness, async (trackId: unknown) => {
    const [source, videoId] = trackParts(trackId);
    if (source !== "youtube" || !videoId) return null;
    const stream = await resolveAudio(videoId).catch(() => null);
    return typeof stream?.loudnessDb === "number" ? stream.loudnessDb : null;
  });
  handle(IPC.quality, async (trackId: unknown) => {
    const [source, id] = trackParts(trackId);
    if (source === "audius" && isAudiusId(id)) return audius.quality(id);
    if (source === "station" && isStationId(id)) return stations.quality(id);
    if (source === "local") {
      const path = local.pathOf(id);
      return path ? fileQuality(path).catch(() => null) : null;
    }
    // a song YouTube has just refused isn't asked for again only to say its bitrate
    if (source !== "youtube" || !id || problemWith(id)) return null;
    const stream = await resolveAudio(id).catch(() => null);
    return stream ? { codec: stream.codec, kbps: Math.round(stream.bitrate / 1000), sampleRate: stream.sampleRate, premium: stream.premiumQuality === true } : null;
  });
  handle(IPC.problem, (trackId: unknown) => {
    const [source, id] = trackParts(trackId);
    if (source === "audius") return audius.problemWith(id);
    if (source === "station") return stations.problemWith(id);
    return source === "youtube" && id ? problemWith(id) : null;
  });
  // any answer at all means the internet is back; YouTube's own connectivity check answers with nothing
  handle(IPC.reachable, () =>
    fetch("https://www.youtube.com/generate_204", { method: "HEAD", signal: AbortSignal.timeout(6_000) }).then(
      () => true,
      () => false,
    ),
  );
  handle(IPC.prefetch, async (trackId: unknown) => {
    const [source, id] = trackParts(trackId);
    if (source === "youtube" && id) await resolveAudio(id).catch(() => undefined);
    if (source === "audius" && isAudiusId(id)) await audius.file(id).catch(() => undefined);
  });

  handle(IPC.audiusSearch, (query: unknown, offset: unknown) => audius.search(stringArg(query, "query").slice(0, 200), Math.min(500, Math.max(0, Math.round(Number(offset) || 0)))));
  handle(IPC.audiusTrending, (genre: unknown) => {
    if (genre !== undefined && !AUDIUS_GENRES.includes(genre as string)) throw new Error("Unknown genre");
    return audius.trending(genre as string | undefined);
  });
  handle(IPC.stationsSearch, (query: unknown) => stations.search(stringArg(query, "query").slice(0, 200)));
  handle(IPC.stationsBrowse, (kind: unknown) => {
    if (!isStationKind(kind)) throw new Error("Unknown kind of station");
    return stations.browse(kind, countryCode());
  });
  handle(IPC.stationsCountry, () => countryName(countryCode() ?? undefined) ?? null);
  handle(IPC.stationsWarm, (trackId: unknown) => {
    const [source, id] = trackParts(trackId);
    if (source === "station" && isStationId(id)) stations.warm(id);
  });

  handle(IPC.libraryGet, () => library.snapshot());
  handle(IPC.setLiked, (track: unknown, liked: unknown) => {
    if (!isSong(track)) throw new Error("Expected a song");
    library.setLiked(track, liked === true);
  });
  handle(IPC.createPlaylist, (name: unknown, tracks: unknown) =>
    library.createPlaylist(stringArg(name, "name").slice(0, 120), tracks === undefined ? [] : tracksArg(tracks)),
  );
  handle(IPC.renamePlaylist, (id: unknown, name: unknown) => library.renamePlaylist(stringArg(id, "playlist id"), stringArg(name, "name").slice(0, 120)));
  handle(IPC.deletePlaylist, (id: unknown) => library.deletePlaylist(stringArg(id, "playlist id")));
  handle(IPC.addToPlaylist, (id: unknown, tracks: unknown) => library.addToPlaylist(stringArg(id, "playlist id"), tracksArg(tracks)));
  handle(IPC.removeFromPlaylist, (id: unknown, itemId: unknown) =>
    library.removeFromPlaylist(stringArg(id, "playlist id"), stringArg(itemId, "item id")),
  );
  handle(IPC.reorderPlaylist, (id: unknown, itemIds: unknown) => {
    if (!Array.isArray(itemIds) || !itemIds.every((x) => typeof x === "string")) throw new Error("Expected item ids");
    library.reorderPlaylist(stringArg(id, "playlist id"), itemIds);
  });
  handle(IPC.recordPlay, (track: unknown, playedMs: unknown) => {
    if (!isSong(track) || typeof playedMs !== "number") throw new Error("Expected a song and a duration");
    library.recordPlay(track, playedMs);
  });
  handle(IPC.clearHistory, () => {
    library.clearHistory();
    // the highlights were made from it; any from imported history come back on the next check
    highlights.clear();
    void highlights.check();
  });
  handle(IPC.setAlbumSaved, (album: unknown, saved: unknown) => library.setAlbumSaved(albumArg(album), saved === true));
  handle(IPC.setMoment, (track: unknown, start: unknown, end: unknown) => {
    if (!isSong(track) || typeof start !== "number" || typeof end !== "number" || !Number.isFinite(start) || !Number.isFinite(end)) {
      throw new Error("Expected a song, a start and an end");
    }
    if (start < 0 || end - start < MOMENT_MIN_S - 0.5 || end - start > MOMENT_MAX_S + 0.5) throw new Error("A moment is 5 to 60 seconds of a song");
    library.setMoment(track, start, end);
  });
  handle(IPC.removeMoment, (trackId: unknown) => library.removeMoment(stringArg(trackId, "song id")));

  handle(IPC.profileGet, () => login.status());
  handle(IPC.profileSignIn, async () => {
    const signedIn = await login.signIn();
    // it finished in the browser, whose page says to come back here
    if (signedIn) callFor(mainWindow);
    return signedIn;
  });
  handle(IPC.profileCancel, () => login.cancel());
  handle(IPC.profileReopen, () => login.reopen());
  handle(IPC.profileSignOut, () => login.signOut());

  handle(IPC.accountsList, () => accounts.list());
  handle(IPC.accountsConnect, async (service: unknown) => {
    const connected = await accounts.connect(serviceArg(service));
    // the sign-in finished in the browser, or on their phone
    if (connected) callFor(mainWindow);
    return connected;
  });
  handle(IPC.accountsCancelConnect, (service: unknown) => accounts.cancelConnect(serviceArg(service)));
  handle(IPC.accountsReopenSignIn, (service: unknown) => accounts.reopenSignIn(serviceArg(service)));
  handle(IPC.accountsDisconnect, (service: unknown, keep: unknown) => accounts.disconnect(serviceArg(service), keep === true));
  handle(IPC.accountsSync, (service: unknown) => accounts.sync(serviceArg(service)));
  handle(IPC.accountsSetPlaylistEnabled, (service: unknown, remoteId: unknown, enabled: unknown) =>
    accounts.setPlaylistEnabled(serviceArg(service), stringArg(remoteId, "playlist id"), enabled === true),
  );
  handle(IPC.accountsSpotifyApp, () => spotifyApp());
  handle(IPC.accountsSetSpotifyApp, (clientId: unknown) => setSpotifyApp(clientId));

  handle(IPC.importFromLink, (url: unknown) => importService.fromLink(stringArg(url, "link").slice(0, 200_000)));
  handle(IPC.importPickFile, async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: "Choose your data export or playlist file",
      properties: ["openFile"],
      filters: [
        { name: "Exports and playlists", extensions: ["zip", "json", "csv", "html"] },
        { name: "All files", extensions: ["*"] },
      ],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });
  handle(IPC.importAnalyze, (path: unknown) => importService.analyze(stringArg(path, "file")));
  handle(IPC.importApply, (token: unknown, choices: unknown) => {
    const c = choices as ExportChoices;
    if (!c || typeof c.history !== "boolean" || !Array.isArray(c.collections) || !c.collections.every((k) => typeof k === "string")) {
      throw new Error("Expected import choices");
    }
    const applied = importService.apply(stringArg(token, "token"), c);
    // new history changes what the home page should show
    if (c.history) void Promise.resolve(applied).then(() => feed.refresh());
    return applied;
  });
  handle(IPC.importList, () => imports.list());
  handle(IPC.importGet, (id: unknown) => imports.get(stringArg(id, "import id")));
  handle(IPC.importChoose, (id: unknown, index: unknown, track: unknown) => {
    if (typeof index !== "number" || (track !== null && !isTrack(track))) throw new Error("Expected a song or nothing");
    imports.choose(stringArg(id, "import id"), index, track);
  });
  handle(IPC.importAcceptSuggestions, (id: unknown) => imports.acceptSuggestions(stringArg(id, "import id")));
  handle(IPC.importFinish, (id: unknown) => imports.finish(stringArg(id, "import id")));
  handle(IPC.importRemove, (id: unknown) => imports.remove(stringArg(id, "import id")));
  handle(IPC.importMatchOne, (source: unknown) => {
    if (!isSourceTrack(source)) throw new Error("Expected a song");
    return matcher.candidates(source);
  });

  handle(IPC.historyInsights, () => history.insights());
  handle(IPC.historyPlaysOf, (trackId: unknown) => library.playsOf(stringArg(trackId, "track id")));
  handle(IPC.historyTopPlaylist, (limit: unknown) => {
    const count = Math.min(200, Math.max(5, Number(limit) || 50));
    const top = history.insights().topSongs.slice(0, count);
    if (top.length === 0) throw new Error("There is no listening history yet");
    const name = `Your top ${top.length}`;
    return imports.create({ name, origin: "encore", destination: { kind: "playlist", name }, tracks: top.map((s) => (s.track ? { ...s.source, track: s.track } : s.source)) });
  });
  const periodArg = (value: unknown) => {
    if (typeof value !== "string" || !parsePeriod(value)) throw new Error("Expected a month or a year");
    return value;
  };
  handle(IPC.highlightsList, () => highlights.list());
  handle(IPC.highlightsOpen, (period: unknown) => highlights.open(periodArg(period)));
  handle(IPC.highlightsSeen, (period: unknown) => highlights.seen(periodArg(period)));
  handle(IPC.highlightsSetNotifications, (on: unknown) => setSetting(db, "notifications.highlights", on === true ? "on" : "off"));

  const pngArg = (value: unknown) => {
    // a PNG made by the share card: the signature, and not absurdly big
    if (!(value instanceof Uint8Array) || value.length < 8 || value.length > 30_000_000 || value[0] !== 0x89 || value[1] !== 0x50 || value[2] !== 0x4e || value[3] !== 0x47) {
      throw new Error("Expected a PNG picture");
    }
    return value;
  };
  handle(IPC.shareToPhone, (png: unknown, title: unknown) => phoneShare.start(pngArg(png), stringArg(title, "title").slice(0, 120)));
  handle(IPC.shareStopPhone, () => phoneShare.stop());
  handle(IPC.shareCopyImage, (png: unknown) => clipboard.write([new ClipboardItem({ "image/png": new Blob([Buffer.from(pngArg(png))], { type: "image/png" }) })]));
  handle(IPC.shareSaveImage, async (png: unknown, name: unknown) => {
    const picture = pngArg(png);
    const file = `${stringArg(name, "name").replace(/[^\w .,()-]+/g, "").trim().slice(0, 80) || "Vyse Music"}.png`;
    const options = { title: "Save the picture", defaultPath: join(app.getPath("pictures"), file), filters: [{ name: "PNG image", extensions: ["png"] }] };
    const { canceled, filePath } = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options);
    if (canceled || !filePath) return null;
    await writeFile(filePath, picture);
    lastSavedPicture = filePath;
    return filePath;
  });
  handle(IPC.shareShowSaved, () => {
    if (lastSavedPicture) shell.showItemInFolder(lastSavedPicture);
  });
  handle(IPC.historyRemoveImported, (origin: unknown) => {
    if (!ORIGINS.includes(origin as ImportOrigin)) throw new Error("Unknown service");
    history.removeOrigin(origin as ImportOrigin);
    void feed.refresh();
  });

  handle(IPC.localState, () => local.getState());
  handle(IPC.localTracks, () => local.tracks());
  handle(IPC.localAddFolder, async () => {
    if (!mainWindow) return local.getState();
    const result = await dialog.showOpenDialog(mainWindow, { title: "Add a music folder", properties: ["openDirectory"] });
    if (!result.canceled && result.filePaths[0]) void local.addFolder(result.filePaths[0]);
    return local.getState();
  });
  handle(IPC.localRemoveFolder, (path: unknown) => {
    const folder = stringArg(path, "folder");
    if (local.folders().includes(folder)) local.removeFolder(folder);
    return local.getState();
  });
  handle(IPC.localRescan, () => void local.rescan());
  handle(IPC.localShowInFolder, (trackId: unknown) => {
    const path = local.pathOf(stringArg(trackId, "track id").replace(/^local:/, ""));
    if (path) shell.showItemInFolder(path);
  });

  handle(IPC.lyricsGet, (track: unknown) => {
    if (!isTrack(track)) throw new Error("Expected a track");
    // what a station plays changes under it
    return isLive(track) ? null : lyrics.get(track);
  });
  handle(IPC.lyricsSaveMyTiming, (track: unknown, lines: unknown) => {
    const kept = cleanLines(lines);
    if (!isTrack(track) || !kept) throw new Error("Expected a track and its timed lines");
    return lyrics.saveMyTiming(track, kept);
  });
  handle(IPC.lyricsClearMyTiming, (track: unknown) => {
    if (!isTrack(track)) throw new Error("Expected a track");
    return lyrics.clearMyTiming(track);
  });
  handle(IPC.lyricsSearch, (query: unknown) => findByLyrics(stringArg(query, "search").slice(0, 300), { searchSongs, lyrics: (track) => lyrics.get(track) }));

  handle(IPC.nowPlayingGet, () => nowPlaying, { fromMini: true });
  handle(IPC.miniOpen, () => mini.open());
  handle(IPC.miniClose, () => mini.close(), { fromMini: true });
  handle(
    IPC.miniExpand,
    () => {
      mini.close();
      if (!mainWindow) return;
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    },
    { fromMini: true },
  );
  handle(IPC.miniConfigure, (config: unknown) => {
    const c = config as Partial<MiniConfig> | null;
    mini.configure({
      showOnMinimize: c?.showOnMinimize === true,
      alwaysOnTop: c?.alwaysOnTop !== false,
      corner: MINI_CORNERS.includes(c?.corner as MiniCorner) ? (c!.corner as MiniCorner) : "remember",
    });
  });

  handle(IPC.discordConfigure, (config: unknown) => {
    const c = config as DiscordConfig;
    if (!c || typeof c.enabled !== "boolean" || typeof c.clientId !== "string") throw new Error("Expected Discord settings");
    discordShowWhenPaused = c.showWhenPaused === true;
    discord.configure(c.enabled, /^\d{15,22}$/.test(c.clientId) ? c.clientId : "");
    updatePresence(true);
  });
  handle(IPC.discordStatus, () => discord.getStatus());

  handle(IPC.feedGet, () => feed.get());
  handle(IPC.feedRefresh, () => feed.refresh());
  handle(IPC.feedCheckReleases, () => feed.checkReleasesOnOpen());
  handle(IPC.feedStatus, () => feed.getStatus());
  handle(IPC.feedIsFollowing, (artistId: unknown) => feed.isFollowing(stringArg(artistId, "artist id")));
  handle(IPC.feedFollow, (value: unknown, on: unknown) => {
    feed.follow(artistArg(value), on === true);
    // followed artists are listed in Your Library
    library.refresh();
  });
  handle(IPC.feedSetNotifications, (on: unknown) => feed.setNotifications(on === true));
  handle(IPC.libraryMoodsGet, () => libraryMoods.get());
  handle(IPC.feedMoodMix, (mood: unknown, fresh: unknown) => {
    if (!isMoodId(mood)) throw new Error("Unknown mood");
    return feed.moodMix(mood, fresh === true);
  });

  handle(IPC.scrobbleStatus, () => scrobbler.status());
  handle(IPC.scrobbleConnectListenBrainz, (token: unknown) => scrobbler.connectListenBrainz(stringArg(token, "token").slice(0, 200)));
  handle(IPC.scrobbleConnectLastfm, (apiKey: unknown, secret: unknown) =>
    scrobbler.connectLastfm(stringArg(apiKey, "API key").slice(0, 200), stringArg(secret, "shared secret").slice(0, 200)),
  );
  handle(IPC.scrobbleDisconnect, (service: unknown) => {
    if (!SCROBBLE_SERVICES.includes(service as ScrobbleService)) throw new Error("Unknown service");
    return scrobbler.disconnect(service as ScrobbleService);
  });

  handle(IPC.appOpenDataFolder, () => void shell.openPath(app.getPath("userData")));
  handle(IPC.appAbout, () => ({ version: app.getVersion(), system: windowsName(release()) }));
  handle(IPC.appSoundSettings, () => void (process.env.ENCORE_NO_BROWSER || shell.openExternal("ms-settings:sound")));
  // the page only says what's in it: who it goes to is set in shared/about.ts
  handle(IPC.appWriteEmail, async (way: unknown, subject: unknown, body: unknown): Promise<MailResult> => {
    const words = stringArg(body, "message").slice(0, LONGEST_MESSAGE + 200);
    const { url, paste } = mailTo(way === "app" ? "app" : "gmail", stringArg(subject, "subject").slice(0, 120), words);
    if (paste) clipboard.writeText(words);
    if (!process.env.ENCORE_NO_BROWSER) await shell.openExternal(url);
    return paste ? "copied" : "opened";
  });
  handle(IPC.appStartup, () => {
    const status = { ...startupStatus(), afterCrash: playedWhenCrashed };
    playedWhenCrashed = false;
    return status;
  });
  handle(IPC.appSetStartup, (on: unknown) => setStartWithWindows(on));
  handle(IPC.appConfigure, (config: unknown) => {
    const c = config as { backgroundPlay?: unknown; youtubeQuality?: unknown } | null;
    backgroundPlay = c?.backgroundPlay !== false;
    setYouTubeQuality(c?.youtubeQuality === "128" ? "128" : "best");
  });
  handle(IPC.appSetTheme, (theme: unknown) => appearance.setTheme(theme));
  handle(IPC.appSetIcon, (choice: unknown) => appearance.setIcon(choice));
  handle(IPC.appPickWallpaper, () => (mainWindow ? appearance.pickWallpaper(mainWindow) : null));
  handle(IPC.appClearWallpaper, () => appearance.clearWallpaper());
  handle(IPC.appSetGlobalKeys, (config: unknown) => globalKeys.configure(config));
  handle(IPC.appPauseGlobalKeys, (paused: unknown) => globalKeys.pause(paused === true));
  handle(IPC.appToggleFullScreen, () => {
    if (!mainWindow) return false;
    mainWindow.setFullScreen(!mainWindow.isFullScreen());
    return mainWindow.isFullScreen();
  });

  handle(IPC.updateStatus, () => updates.get());
  handle(IPC.updateCheck, () => updates.check());
  handle(IPC.updateInstall, () => updates.install());

  handle(IPC.windowGetState, () => (mainWindow ? windowState(mainWindow) : { maximized: false, fullScreen: false, focused: true, visible: true, inTray: false }));
}

// opened again by hand. Windows starting it at sign-in, when it's already open, isn't that
app.on("second-instance", (_event, argv) => {
  if (!argv.includes(AT_LOGIN_ARG)) showMainWindow();
});
app.on("before-quit", () => {
  quitting = true;
  tray.hide();
  phoneShare.stop();
});
app.on("will-quit", () => globalKeys.dispose());

app.whenReady().then(() => {
  // a Store copy already has its package's ID, which its taskbar pin and notifications use.
  // A copy run from source gets an ID of its own: showing a notification makes Electron write a
  // Start menu shortcut for the ID it has ("Electron", from source), and one with the installed
  // app's ID hides the real Vyse Music from Start, so it can't be found or pinned
  if (!process.windowsStore) app.setAppUserModelId(app.isPackaged ? "app.encore.player" : "app.encore.player.dev");
  const userData = app.getPath("userData");
  configureYouTube({ cacheDir: join(userData, "youtube-cache") });
  db = openDatabase(join(userData, "library.db"));
  appearance = new Appearance({
    db,
    userData,
    icons: { white: icon, black: iconBlack },
    onTheme: () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      mainWindow.setTitleBarOverlay(appearance.titleBarOverlay);
      mainWindow.setBackgroundColor(appearance.backgroundColor);
    },
    onIcon: (path) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setIcon(path);
      mini?.setIcon(path);
      tray.setIcon(path);
    },
  });
  tray.setIcon(appearance.iconPath);
  library = new Library(db);
  matcher = new Matcher(db, { searchSongs, searchVideos, trackById });
  imports = new ImportManager(db, library, matcher);
  history = new ListeningHistory(db, matcher);
  importService = new ImportService(imports, history, { playlist, album, trackById });
  local = new LocalLibrary(db, join(userData, "artwork"));
  lyrics = new LyricsService(db, {
    youtubeLyrics,
    // the original of a slowed or sped-up edit: the first song result that isn't itself an edit
    originalOf: async (title, artistName) => {
      const songs = await searchSongs(artistName ? `${title} ${artistName}` : title);
      const original = songs.find((s) => !editOf(s.title) && s.durationMs > 0);
      return original ? { videoId: original.sourceId, title: original.title, artist: original.artists[0]?.name ?? "", durationMs: original.durationMs } : null;
    },
    localPath: (id) => local.pathOf(id),
  });
  songMoods = new SongMoods(db, {
    // a file of yours has the tags of the same song on YouTube Music, when it's surely there
    tags: async (track) => {
      const id = track.source === "youtube" ? track.sourceId : track.source === "local" ? await matcher.surely(track) : null;
      return id ? songTags(id) : [];
    },
    words: (track) => lyrics.wordCounts(track),
  });
  libraryMoods = new LibraryMoodsService(db, library, songMoods);
  feed = new FeedService(db, library, matcher, { searchArtists, artist, moodRadio, moodPlaylists, playlist }, notifyReleases, songMoods);
  accounts = new AccountSync({ db, library, matcher, ...accountConnections(), follow: (artists, lookups) => feed.followFromAccount(artists, lookups) });
  scrobbler = new Scrobbler(db, { lastfm: new Lastfm(), listenbrainz: new ListenBrainz() }, electronVault, (url) => void shell.openExternal(url));
  // only installed copies update themselves, and not ones from the Microsoft Store, which does it;
  // test runs can opt in with ENCORE_UPDATES=1
  const fromStore = process.windowsStore === true;
  updates = new Updater(app.isPackaged && !fromStore && (!process.env.ENCORE_USER_DATA || process.env.ENCORE_UPDATES === "1"), fromStore);
  mini = new MiniPlayer({
    preload: join(import.meta.dirname, "../preload/index.cjs"),
    icon: appearance.iconPath,
    stateFile: join(userData, "mini-player.json"),
    load: (win) => loadRenderer(win, "mini"),
    onVisible: (visible) => send(IPC.miniVisible, visible),
    onReady: (win) => nowPlaying && win.webContents.send(IPC.nowPlayingUpdate, nowPlaying),
  });

  const send = (channel: string, value: unknown) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, value);
  };
  library.onChange((snapshot) => send(IPC.libraryChanged, snapshot));
  imports.onChange((jobs) => send(IPC.importsChanged, jobs));
  local.onState((state) => send(IPC.localStateChanged, state));
  discord.onStatus((status) => send(IPC.discordStatusChanged, status));
  feed.onChange((value) => send(IPC.feedChanged, value));
  feed.onStatus((status) => send(IPC.feedStatusChanged, status));
  libraryMoods.onChange((moods) => send(IPC.libraryMoodsChanged, moods));
  scrobbler.onStatus((status) => send(IPC.scrobbleStatusChanged, status));
  updates.onStatus((status) => send(IPC.updateStatusChanged, status));
  accounts.onChange((list) => send(IPC.accountsChanged, list));
  login = createLogin((status) => send(IPC.profileChanged, status));
  // only the app's own page may ask anything of the computer, and there are no others
  session.defaultSession.setPermissionRequestHandler((_page, _permission, answer, details) => answer(details.isMainFrame));
  highlights = new Highlights(db, {
    now,
    months: () => history.rewindMonths().map(({ year, month }) => ({ year, month })),
    make: makeHighlight,
    notify: notifyHighlight,
    changed: (list) => send(IPC.highlightsChanged, list),
  });
  // once the app has settled, then just after each midnight and after the computer wakes
  setTimeout(() => void highlights.check(), 8000);
  scheduleHighlights();
  powerMonitor.on("resume", () => {
    void highlights.check();
    scheduleHighlights();
  });

  handleMediaProtocol({
    localPath: (id) => local.pathOf(id),
    artworkDir: join(userData, "artwork"),
    wallpaperDir: appearance.wallpaperDir,
    wallpaperTypes: WALLPAPER_TYPES,
    audius,
    stations,
  });
  registerIpc();
  registerPlayerSync();
  if (openedAtLogin) {
    // opened by Windows at sign-in: it waits in the tray, with the last song, and builds its window only when
    // it's opened or asked to play
    let track: unknown = null;
    try {
      track = JSON.parse(getSetting(db, "player.last") ?? "null");
    } catch {
      // a damaged setting only costs the song's name in the tray
    }
    if (isTrack(track)) nowPlaying = { track, playing: false, position: 0, duration: track.durationMs / 1000, liked: false, at: Date.now() };
    tray.show();
    tray.update(nowPlaying);
  } else openWindow(true);
  // an update makes the Start menu and desktop shortcuts again, with the program's own icon
  setTimeout(() => void appearance.syncShortcuts(), 5000);
  imports.resume();
  local.start();
  feed.start();
  libraryMoods.start();
  scrobbler.start();
  updates.start();
  accounts.start();
});

app.on("window-all-closed", () => {
  discord.disconnect();
  feed?.dispose();
  libraryMoods?.dispose();
  songMoods?.dispose();
  accounts?.dispose();
  scrobbler?.dispose();
  updates?.dispose();
  imports?.dispose();
  local?.dispose();
  db?.close();
  app.quit();
});
