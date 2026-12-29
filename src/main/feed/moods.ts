import type { Track } from "@shared/types";
import type { Mood, MoodId } from "@shared/moods";
import { fitsMood, flavourOf, moodsOfSong, type MoodSigns } from "@shared/moodOf";
import { songKey } from "../matching/text";
import { shuffle } from "./taste";

// Playlists by mood: your own songs are grouped by how they feel, not by who sings them, and each group becomes a playlist
// with songs of the same mood you haven't heard.

/** longer than this is a full album or an hour-long mix, not a song */
const MAX_TRACK_MS = 12 * 60_000;
const fits = (t: Track) => !t.durationMs || t.durationMs <= MAX_TRACK_MS;

export interface MoodSong {
  track: Track;
  /** null when nothing is known about it yet */
  signs: MoodSigns | null;
  /** how much you play it lately */
  score: number;
}

export interface MoodGroup {
  /** "sad-hindi" */
  id: string;
  mood: MoodId;
  /** what most of them have in common, such as "Hindi" */
  flavour: string | null;
  songs: MoodSong[];
  weight: number;
}

/** fewer songs than this say too little for a playlist */
const LEAST_SONGS = 3;
/** a mood is split by language when each side has this many, and this much of it */
const SPLIT_SONGS = 5;
const SPLIT_SHARE = 0.28;
const MOSTLY = 0.65;
/** a song's second mood counts for less */
const SECOND = 0.6;

/** your songs as groups of one mood each, the moods you play most first */
export function groupByMood(songs: MoodSong[]): MoodGroup[] {
  const byMood = new Map<MoodId, MoodSong[]>();
  for (const song of songs) {
    if (!song.signs) continue;
    moodsOfSong(song.signs).forEach((mood, i) => byMood.set(mood, [...(byMood.get(mood) ?? []), { ...song, score: song.score * (i === 0 ? 1 : SECOND) }]));
  }
  const groups: MoodGroup[] = [];
  const add = (mood: MoodId, flavour: string | null, list: MoodSong[]) => {
    if (list.length < LEAST_SONGS) return;
    const sorted = [...list].sort((a, b) => b.score - a.score);
    groups.push({ id: [mood, flavour].filter(Boolean).join("-").toLowerCase().replace(/[^a-z]+/g, "-"), mood, flavour, songs: sorted, weight: sorted.reduce((sum, s) => sum + s.score, 0) });
  };
  for (const [mood, list] of byMood) {
    const flavours = new Map<string | null, MoodSong[]>();
    for (const song of list) {
      const flavour = flavourOf(song.signs!.tags);
      flavours.set(flavour, [...(flavours.get(flavour) ?? []), song]);
    }
    const big = [...flavours].filter(([, l]) => l.length >= SPLIT_SONGS && l.length >= list.length * SPLIT_SHARE);
    const most = [...flavours].sort((a, b) => b[1].length - a[1].length)[0];
    if (big.length > 1) for (const [flavour, l] of big) add(mood, flavour, l);
    else if (most[0] && most[1].length >= list.length * MOSTLY) add(mood, most[0], most[1]);
    else add(mood, null, list);
  }
  return groups.sort((a, b) => b.weight - a.weight);
}

/** a song that belongs in a group's playlist: the same mood, and the same language when that's what they share */
export const belongs = (signs: MoodSigns, group: Pick<MoodGroup, "mood" | "flavour">) => fitsMood(signs, group.mood) && (!group.flavour || flavourOf(signs.tags) === group.flavour);

const TITLES: Record<MoodId, [plain: string, flavoured: (f: string) => string]> = {
  chill: ["Chill", (f) => `Chill ${f}`],
  energize: ["Energy", (f) => `${f} energy`],
  focus: ["Focus", (f) => `${f} focus`],
  warm: ["Romance", (f) => `${f} romance`],
  "feel-good": ["Feel good", (f) => `Feel-good ${f}`],
  party: ["Party", (f) => `${f} party`],
  workout: ["Workout", (f) => `${f} workout`],
  sad: ["Sad songs", (f) => `Sad ${f} songs`],
  sleep: ["Sleep", (f) => `${f} for sleep`],
};

export const titleOf = (group: Pick<MoodGroup, "mood" | "flavour">): string => (group.flavour ? TITLES[group.mood][1](group.flavour) : TITLES[group.mood][0]);

/** a song's name without the film it's from and such */
export const shortTitle = (title: string): string => title.replace(/\s*[([].*$/, "").trim() || title;

/** "Tum Hi Ho, Channa Mereya and 28 more" */
export function describePlaylist(tracks: Track[]): string {
  const names = [...new Set(tracks.map((t) => shortTitle(t.title)))].slice(0, 2);
  const more = tracks.length - names.length;
  return more > 0 ? `${names.join(", ")} and ${more} more` : names.join(" and ");
}

/** songs to start a mood's radios from, a few of the most played of its best ones; the same all day */
export const pickSeeds = (songs: MoodSong[], random: () => number, count = 3): Track[] => shuffle(songs.slice(0, 10), random).slice(0, count).map((s) => s.track);

/** the radios taken in turns, one song from each: no repeats, no songs in `heard`, nothing longer than a song */
export function inTurns(radios: Track[][], heard: Set<string>): Track[] {
  const seen = new Set(heard);
  const out: Track[] = [];
  for (let i = 0; i < Math.max(0, ...radios.map((r) => r.length)); i++) {
    for (const radio of radios) {
      const track = radio[i];
      if (!track || !fits(track)) continue;
      const key = keyOf(track);
      if (seen.has(track.id) || seen.has(key)) continue;
      seen.add(track.id);
      seen.add(key);
      out.push(track);
    }
  }
  return out;
}

export const keyOf = (track: Track): string => songKey(track.artists[0]?.name ?? "", track.title);

/** yours and new ones by turns, opening with yours: no repeats, and never the same artist twice in a row while there's another */
export function weave(yours: Track[], fresh: Track[], random: () => number, length = 30): Track[] {
  const lists = [shuffle(yours.filter(fits), random), [...fresh]];
  const seen = new Set<string>();
  const out: Track[] = [];
  const take = (list: Track[], anyone = false): boolean => {
    for (let i = list.length - 1; i >= 0; i--) if (seen.has(list[i].id) || seen.has(keyOf(list[i]))) list.splice(i, 1);
    const previous = out[out.length - 1]?.artists[0]?.name;
    const index = anyone ? 0 : list.findIndex((t) => t.artists[0]?.name !== previous);
    if (index < 0 || !list[index]) return false;
    const [track] = list.splice(index, 1);
    seen.add(track.id);
    seen.add(keyOf(track));
    out.push(track);
    return true;
  };
  while (out.length < length) {
    const [first, second] = out.length % 2 === 0 ? lists : [lists[1], lists[0]];
    if (!take(first) && !take(second) && !take(first, true) && !take(second, true)) break;
  }
  return out;
}

/** "Chill songs like Kesariya and Tum Hi Ho", or "Focus music inspired by…" when none of those songs suit the mood themselves */
export function describeMood(mood: Mood, seeds: Track[], suitsMood: (t: Track) => boolean = () => true): string {
  const suiting = seeds.filter(suitsMood).slice(0, 2);
  const named = suiting.length > 0 ? suiting : seeds.slice(0, 2);
  if (named.length === 0) return `${mood.name} picks from YouTube Music`;
  const titles = named.map((t) => shortTitle(t.title)).join(" and ");
  return suiting.length > 0 ? `${mood.name} songs like ${titles}` : `${mood.name} music inspired by ${titles}`;
}
