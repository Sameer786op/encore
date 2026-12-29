// The moods songs are grouped by (shared/moodOf.ts says which a song has), and playlists are made of.
// `code` picks YouTube Music's radio for a song tuned to the mood ("RDAT" + code + video id), and `page` is its
// Moods & moments page, for when there's no history yet.

export const MOOD_IDS = ["chill", "energize", "focus", "warm", "feel-good", "party", "workout", "sad", "sleep"] as const;

export type MoodId = (typeof MOOD_IDS)[number];

export interface Mood {
  id: MoodId;
  name: string;
  code: string;
  page: string;
  /** the orb's colours, light to deep */
  colors: [string, string, string];
}

export const MOODS: Mood[] = [
  { id: "chill", name: "Chill", code: "mXv", page: "Chill", colors: ["#9ff3e6", "#3fa7d6", "#5b4bb7"] },
  { id: "energize", name: "Energy", code: "mYv", page: "Energize", colors: ["#ffe27a", "#ff7a3d", "#e5265e"] },
  { id: "focus", name: "Focus", code: "mav", page: "Focus", colors: ["#c9f7a6", "#38b98a", "#1d5f73"] },
  { id: "warm", name: "Romance", code: "mdv", page: "Romance", colors: ["#ffd6a0", "#ff8a7a", "#c2416f"] },
  { id: "feel-good", name: "Feel good", code: "mbv", page: "Feel good", colors: ["#fff3a3", "#ffc14d", "#ff6f91"] },
  { id: "party", name: "Party", code: "mev", page: "Party", colors: ["#ffa6f0", "#d63bd6", "#5a2bd9"] },
  { id: "workout", name: "Workout", code: "mZv", page: "Workout", colors: ["#ffcf6b", "#ff4b2b", "#9c1c3c"] },
  { id: "sad", name: "Sad", code: "mcv", page: "Sad", colors: ["#b9c9e8", "#5a73b0", "#27305e"] },
  { id: "sleep", name: "Sleep", code: "mfv", page: "Sleep", colors: ["#c3b8ff", "#5d5fd6", "#1c1f5c"] },
];

/** moods people reach for at this time of day, by how many places they move up */
function suits(hour: number, weekend: boolean): Partial<Record<MoodId, number>> {
  if (hour >= 5 && hour < 11) return { "feel-good": 3, focus: 2, workout: 2, energize: 1 };
  if (hour >= 11 && hour < 17) return { focus: 2, energize: 1, "feel-good": 1 };
  if (hour >= 17 && hour < 22) return { party: weekend ? 4 : 2, warm: 2, chill: 1 };
  return { sleep: 4, chill: 3, sad: 2, warm: 1 };
}

/** playlists with the ones that suit the time of day further ahead; otherwise in the order they came */
export function forNow<T extends { mood?: MoodId }>(playlists: T[], now: Date): T[] {
  const up = suits(now.getHours(), [5, 6].includes(now.getDay()));
  return playlists
    .map((playlist, i) => ({ playlist, at: i - (playlist.mood ? (up[playlist.mood] ?? 0) : 0), i }))
    .sort((a, b) => a.at - b.at || a.i - b.i)
    .map(({ playlist }) => playlist);
}

export const isMoodId = (value: unknown): value is MoodId => typeof value === "string" && (MOOD_IDS as readonly string[]).includes(value);

export const moodById = (id: MoodId): Mood => MOODS.find((m) => m.id === id)!;
