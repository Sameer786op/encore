import { create } from "zustand";
import type { GlobalKeysConfig } from "@shared/shortcuts";
import type { YouTubeQuality } from "@shared/sources";
import type { AppIconChoice, MiniConfig } from "@shared/types";
import { DEFAULT_EQ, type EqSettings } from "@/audio/eq";
import { DEFAULT_SPACE, normalizeSpace, type SpaceSettings } from "@/player/spatial";

export interface Settings {
  /** 0 means songs follow each other without a gap */
  crossfadeSeconds: number;
  /** when off, songs from the same album play back to back without fading */
  crossfadeSameAlbum: boolean;
  /** the next song starts where this one really ends (a fade-out or silence), not a set time before the end of the file */
  smartTransitions: boolean;
  /** play every song at about the same loudness */
  levelling: boolean;
  /** YouTube Music's songs at the best quality on offer, or at about 128 kbps for less data */
  youtubeQuality: YouTubeQuality;
  /** the free sources beside YouTube Music: whether each shows in Search */
  sources: { audius: boolean; radio: boolean };
  /** play songs exactly as they come: the EQ, levelling, speed and reverb step aside (and keep their settings); spatial sound stays */
  pureSound: boolean;
  eq: EqSettings;
  /** playback speed (1 is normal), whether the key stays put when it changes, and reverb from 0 to 1 */
  sound: { speed: number; keepPitch: boolean; reverb: number };
  /** Spatial Audio (the song as from speakers in a room) or 8D (going round your head), for headphones; works with Pure sound too */
  space: SpaceSettings;
  lyricsSize: "small" | "medium" | "large";
  /** the Finish-rate gauge and the Bass, Loudness and stream readings pinned round the playing song's cover, on Home and in the full-screen player */
  songDetails: boolean;
  /**
   * a line of light round the window while the full-screen player shows lyrics:
   * colours is a preset id from visuals/edgeColors, "rainbow", "artwork" or "custom";
   * speed and glow go from 0 to 100; pulse swells it with the bass
   */
  edgeLight: { enabled: boolean; colors: string; custom: [string, string]; speed: number; glow: number; pulse: boolean };
  miniPlayer: MiniConfig;
  discord: { enabled: boolean; clientId: string; showWhenPaused: boolean };
  /** a desktop notification when an artist you listen to puts out something new */
  releaseAlerts: boolean;
  /** a desktop notification when a month's highlights or the year's Wrap is ready */
  highlightAlerts: boolean;
  /** Liquid Glass look: clear lets more of the picture through, tinted is easier to read, custom is set per area */
  glass: "clear" | "tinted" | "custom";
  /** with custom glass: how see-through (0-100) and how blurred (px) each area is */
  glassAreas: Record<GlassArea, { opacity: number; blur: number }>;
  theme: "dark" | "light" | "system";
  /** the logo in the app and the icon on the taskbar, in the tray and on the shortcuts: the white tile or the black one */
  appIcon: AppIconChoice;
  /** a preset id from ui/colors, or "custom" for customAccent */
  accent: string;
  customAccent: string;
  /** the lake of lava your music stands on: moving, a lighter one for slower computers, or none */
  sea: "full" | "light" | "off";
  /** what fills the window behind everything: the look's own dark (or light) page with a breath of the cover, the playing cover, a picture of your own, or a plain colour */
  background: "signature" | "artwork" | "wallpaper" | "plain";
  /** blur in px and dim from 0 to 1, for the artwork wash and for a wallpaper */
  artworkLook: { blur: number; dim: number };
  wallpaper: { url: string | null; blur: number; dim: number };
  /** closing the window while music plays keeps it going from the system tray */
  backgroundPlay: boolean;
  /** music that was playing when the app closed carries on from the same spot when it opens */
  continueOnOpen: boolean;
  /** pause when the headphones or speakers being played on are disconnected */
  pauseOnUnplug: boolean;
  /** what double-clicking (or pressing Enter on) a song in a list does */
  doubleClick: "play" | "queue";
  /** keyboard shortcuts changed from their defaults, by command id (ui/shortcuts); [] turns one off */
  shortcuts: Record<string, string[]>;
  /** shortcuts that work while Vyse Music is in the background */
  globalKeys: GlobalKeysConfig;
  /** which look these settings were last saved under; 2 is Ember & Moss, 3 is Mercury, 5 is Lava (4 was never released) */
  lookVersion: number;
}

export type GlassArea = "sidebar" | "player" | "panels";

const STORAGE_KEY = "encore.settings.v1";

export const DEFAULT_SETTINGS: Settings = {
  crossfadeSeconds: 0,
  crossfadeSameAlbum: false,
  smartTransitions: true,
  levelling: true,
  youtubeQuality: "best",
  sources: { audius: true, radio: true },
  pureSound: false,
  eq: DEFAULT_EQ,
  sound: { speed: 1, keepPitch: false, reverb: 0 },
  space: DEFAULT_SPACE,
  lyricsSize: "medium",
  songDetails: false,
  edgeLight: { enabled: false, colors: "neon", custom: ["#ff2fd0", "#3a8bff"], speed: 50, glow: 50, pulse: true },
  miniPlayer: { showOnMinimize: false, alwaysOnTop: true, corner: "remember" },
  discord: { enabled: false, clientId: "", showWhenPaused: false },
  releaseAlerts: true,
  highlightAlerts: true,
  glass: "clear",
  glassAreas: {
    sidebar: { opacity: 30, blur: 22 },
    player: { opacity: 30, blur: 22 },
    panels: { opacity: 30, blur: 22 },
  },
  theme: "dark",
  appIcon: "white",
  sea: "full",
  accent: "lava",
  customAccent: "#ff5a1f",
  background: "signature",
  artworkLook: { blur: 90, dim: 0.58 },
  wallpaper: { url: null, blur: 0, dim: 0.3 },
  backgroundPlay: true,
  continueOnOpen: true,
  pauseOnUnplug: true,
  doubleClick: "play",
  shortcuts: {},
  globalKeys: { enabled: true, keys: {} },
  lookVersion: 5,
};

/** settings saved before Lava move to its colour once. A colour you picked yourself under Mercury stays, and so does a
 *  picture of your own or a plain page */
function upgradeLook(saved: Partial<Settings>): Partial<Settings> {
  const from = saved.lookVersion ?? 1;
  if (Object.keys(saved).length === 0 || from >= 5) return saved;
  return {
    ...saved,
    // the simpler look starts without the readings; they're one click away in the full-screen player
    songDetails: from === 4 && saved.songDetails === true,
    accent: from >= 3 && saved.accent && saved.accent !== "mercury" ? saved.accent : "lava",
    background: from >= 3 || saved.background === "wallpaper" || saved.background === "plain" ? (saved.background ?? "signature") : "signature",
    lookVersion: 5,
  };
}

function load(): Settings {
  try {
    const saved = upgradeLook(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<Settings>);
    return {
      ...DEFAULT_SETTINGS,
      ...saved,
      eq: { ...DEFAULT_SETTINGS.eq, ...saved.eq },
      sound: { ...DEFAULT_SETTINGS.sound, ...saved.sound },
      space: normalizeSpace(saved.space),
      edgeLight: { ...DEFAULT_SETTINGS.edgeLight, ...saved.edgeLight },
      miniPlayer: { ...DEFAULT_SETTINGS.miniPlayer, ...saved.miniPlayer },
      discord: { ...DEFAULT_SETTINGS.discord, ...saved.discord },
      sources: { ...DEFAULT_SETTINGS.sources, ...saved.sources },
      glassAreas: {
        sidebar: { ...DEFAULT_SETTINGS.glassAreas.sidebar, ...saved.glassAreas?.sidebar },
        player: { ...DEFAULT_SETTINGS.glassAreas.player, ...saved.glassAreas?.player },
        panels: { ...DEFAULT_SETTINGS.glassAreas.panels, ...saved.glassAreas?.panels },
      },
      artworkLook: { ...DEFAULT_SETTINGS.artworkLook, ...saved.artworkLook },
      wallpaper: { ...DEFAULT_SETTINGS.wallpaper, ...saved.wallpaper },
      shortcuts: { ...saved.shortcuts },
      globalKeys: { ...DEFAULT_SETTINGS.globalKeys, ...saved.globalKeys, keys: { ...saved.globalKeys?.keys } },
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

interface SettingsStore extends Settings {
  update(patch: Partial<Settings>): void;
  updateEq(patch: Partial<EqSettings>): void;
}

export const useSettings = create<SettingsStore>((set, get) => ({
  ...load(),
  update(patch) {
    set(patch);
    persist(get());
  },
  updateEq(patch) {
    set({ eq: { ...get().eq, ...patch } });
    persist(get());
  },
}));

// the mini player window shares this storage; it hears about changes made in the main window
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEY) useSettings.setState(load());
  });
}

function persist(state: SettingsStore): void {
  const { update: _u, updateEq: _e, ...settings } = state;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // settings simply won't survive a restart
  }
}
