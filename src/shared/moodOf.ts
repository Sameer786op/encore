import { MOOD_IDS, type MoodId } from "./moods";
import type { WordCounts } from "./moodWords";

// The mood of a song, worked out from the song itself rather than from who listens to it: YouTube Music's own tags for it,
// and how many sad, loving, dancing and fighting words it has. The tags alone put every Hindi ballad in one heap: a
// heartbreak and a wedding song both come as "Romance, Chill, Upbeat".
//
// The Android and iPhone apps have the same rules (core/MoodOf.kt, VyseCore/MoodOf.swift), checked against the same songs.

export interface MoodSigns {
  /** YouTube Music's tuning chips for the song: "Romance", "Downbeat", "Hindi", "2010s"… */
  tags: string[];
  /** null when its words aren't known, or it has none */
  words?: WordCounts | null;
}

export type MoodScores = Record<MoodId, number>;

/** fewer words than this say little */
const ENOUGH_WORDS = 30;
/** a mood counts from here on */
const LEAST = 1.5;
/** a song is in a second mood too when that's nearly as strong */
const NEAR = 0.8;
/** and fits among songs of a mood that's at least this near its strongest */
const FITS = 0.6;

export function moodScores({ tags, words }: MoodSigns): MoodScores {
  const has = (tag: string) => tags.includes(tag);
  const lively = has("Party") || has("Pump-up") || has("Workout");
  const soft = !lively && (has("Chill") || has("Romance") || has("Downbeat") || has("Sleep"));
  const s = Object.fromEntries(MOOD_IDS.map((id) => [id, 0])) as MoodScores;

  if (has("Downbeat")) s.sad += 2.6;
  if (has("Romance")) s.warm += lively ? 0.7 : 2.2;
  if (has("Party")) s.party += has("Focus") ? 1 : 2.6;
  // nearly everything that pumps is tagged for both, and would be in two groups that are the same: tagged for both it's
  // for a workout, tagged Pump-up alone it's energy
  const both = has("Pump-up") && has("Workout");
  if (has("Pump-up")) s.energize += both ? 1.8 : 2.8;
  if (has("Workout")) s.workout += both ? 3.6 : 2;
  // most dance songs are tagged as pump-up too: the ones that are upbeat are for a party, the others for getting going
  if (has("Party") && has("Pump-up")) s[has("Upbeat") ? "party" : both ? "workout" : "energize"] += 0.9;
  // it hangs on nearly every Hindi song, slow ones too, so it only counts on its own
  if (has("Upbeat")) s["feel-good"] += soft ? 0.3 : has("Party") ? 1.6 : 2.4;
  if (has("Chill")) s.chill += lively ? 0.9 : 1.9;
  if (has("Focus")) s.focus += lively ? 0.4 : 2.4;
  if (has("Sleep")) s.sleep += lively ? 0 : 2.6;

  if (words && words.all >= ENOUGH_WORDS) {
    const per100 = (n: number) => (n / words.all) * 100;
    const [sad, love, party, fight] = [words.sad, words.love, words.party, words.fight].map(per100);
    if (!lively) {
      s.sad += Math.min(3, sad * 1.2);
      s.warm += Math.min(2, love * 0.6);
      // a love song about losing it isn't a warm one
      if (sad > love && sad >= 1) s.warm = Math.max(0, s.warm - 1.4);
      if (sad >= 1) s["feel-good"] *= 0.5;
    }
    s.party += Math.min(2, party * 0.8);
    if (lively || tags.length === 0) s.energize += Math.min(1.8, fight * 0.9);
  }
  return s;
}

/** the moods a song belongs to, strongest first: one, or two when they're close; none when nothing says */
export function moodsOfSong(signs: MoodSigns): MoodId[] {
  const ranked = (Object.entries(moodScores(signs)) as [MoodId, number][]).filter(([, n]) => n >= LEAST).sort((a, b) => b[1] - a[1]);
  return ranked.filter(([, n]) => n >= ranked[0][1] * NEAR).slice(0, 2).map(([id]) => id);
}

/** looser than the above: whether a song would sit well among others of a mood */
export function fitsMood(signs: MoodSigns, mood: MoodId): boolean {
  const scores = moodScores(signs);
  return scores[mood] >= LEAST && scores[mood] >= Math.max(...Object.values(scores)) * FITS;
}

const LANGUAGES = new Set([
  "Hindi", "Punjabi", "Tamil", "Telugu", "Malayalam", "Kannada", "Marathi", "Gujarati", "Bengali", "Bhojpuri", "Haryanvi", "Urdu", "Odia", "Assamese", "Rajasthani",
  "English", "Spanish", "Portuguese", "French", "German", "Italian", "Turkish", "Arabic", "Persian", "Russian", "Korean", "Japanese", "Mandarin", "Cantonese", "Thai", "Vietnamese", "Indonesian",
]);

/** YouTube Music's name for a scene, and what people call it */
const SCENES = [
  ["Desi hip-hop", "Desi hip-hop"],
  ["Funk carioca", "Brazilian funk"],
  ["K-Pop", "K-pop"],
] as const;

/** what people would call the kind of song it is before its mood: its language, or a scene of its own */
export function flavourOf(tags: string[]): string | null {
  for (const [tag, name] of SCENES) if (tags.includes(tag)) return name;
  return tags.find((t) => LANGUAGES.has(t)) ?? null;
}
