import { create } from "zustand";
import { searchFor } from "@shared/sources";
import { isLive, type Station, type StationNow, type Track } from "@shared/types";
import { useLibrary } from "@/library/store";
import { navigate } from "@/nav/store";
import type { PlayContext } from "@/player/queue";
import { useSearch } from "@/search/store";
import { toast } from "@/ui/toast";
import { useView } from "@/ui/view";

// Radio stations: the ones you keep, and what the one that's on is playing. A station isn't a song, so it stays out of Liked
// Songs, playlists and history; its heart keeps it here instead.

const STORAGE_KEY = "encore.stations.v1";
const MOST = 200;

interface StationsStore {
  saved: Station[];
  /** the song the station that's on says it plays, and what it really broadcasts at */
  now: StationNow | null;
}

function load(): Station[] {
  try {
    const list = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as Station[];
    return Array.isArray(list) ? list.filter((s) => isLive(s?.track) && typeof s.track.title === "string") : [];
  } catch {
    return [];
  }
}

export const useStations = create<StationsStore>(() => ({ saved: load(), now: null }));

/** stations seen in a list, for keeping one with its bitrate and country */
const seen = new Map<string, Station>();
export function noteStations(list: Station[]): Station[] {
  for (const station of list) seen.set(station.track.id, station);
  return list;
}

export const stationsContext = (label: string): PlayContext => ({ kind: "stations", label, id: `stations:${label}` });

function toggleSaved(track: Track): void {
  const { saved, now } = useStations.getState();
  const kept = saved.some((s) => s.track.id === track.id);
  const quality = now?.id === track.sourceId ? now.quality : undefined;
  const station: Station = seen.get(track.id) ?? { track, codec: "", kbps: quality?.kbps ?? 0 };
  const next = kept ? saved.filter((s) => s.track.id !== track.id) : [station, ...saved].slice(0, MOST);
  useStations.setState({ saved: next });
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // kept until the app closes
  }
  toast(kept ? `Removed "${track.title}" from your stations` : `Kept "${track.title}". It comes first in Live radio.`);
}

// ---- the heart, for songs and stations alike ----

export function isHearted(track: Track): boolean {
  return isLive(track) ? useStations.getState().saved.some((s) => s.track.id === track.id) : useLibrary.getState().likedIds.has(track.id);
}

export function useHearted(track: Track): boolean {
  const liked = useLibrary((s) => s.likedIds.has(track.id));
  const kept = useStations((s) => s.saved.some((k) => k.track.id === track.id));
  return isLive(track) ? kept : liked;
}

export function toggleHeart(track: Track): void {
  if (isLive(track)) toggleSaved(track);
  else void useLibrary.getState().toggleLiked(track);
}

/** what the heart does, by name */
export const heartLabel = (track: Track, on: boolean) => (isLive(track) ? (on ? "Remove from your stations" : "Keep this station") : on ? "Remove from Liked Songs" : "Add to Liked Songs");

// ---- what's on the air ----

/** a track as it's shown while it plays: for a station that says which song is on, that song, on that station */
export function asHeard(track: Track, now: StationNow | null): Track {
  if (!isLive(track) || now?.id !== track.sourceId || !now.song) return track;
  return { ...track, title: now.song, artists: [{ name: track.title }] };
}

export function useAsHeard(track: Track | null): Track | null {
  const now = useStations((s) => (isLive(track) ? s.now : null));
  return track && asHeard(track, now);
}

/** the song a station is playing, looked up, so it can be played whole, liked and kept */
export function findSong(song: string): void {
  useView.getState().closeFullscreen();
  useSearch.getState().setTab("all");
  useSearch.getState().submit(searchFor(song));
  navigate({ name: "search" });
}

export const connectStations = (): (() => void) => window.encore.stations.onNow((now) => useStations.setState({ now }));
