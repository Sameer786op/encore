// The free sources beside YouTube Music, and what can be picked on their pages.

export type StationKind = "near" | "hits" | "bollywood" | "punjabi" | "hiphop" | "dance" | "lofi" | "phonk" | "rock" | "jazz" | "classical" | "best";

/** the kinds of radio station to pick from; `tag` is what the station directory calls it */
export const STATION_KINDS: { id: StationKind; name: string; tag?: string }[] = [
  // the page puts the country's name here
  { id: "near", name: "Near you" },
  { id: "best", name: "320 kbps" },
  { id: "hits", name: "Hits", tag: "top 40" },
  { id: "bollywood", name: "Bollywood", tag: "bollywood" },
  { id: "punjabi", name: "Punjabi", tag: "punjabi" },
  { id: "hiphop", name: "Hip-hop", tag: "hip hop" },
  { id: "dance", name: "Dance", tag: "dance" },
  { id: "phonk", name: "Phonk", tag: "phonk" },
  { id: "lofi", name: "Lo-fi", tag: "lofi" },
  { id: "rock", name: "Rock", tag: "rock" },
  { id: "jazz", name: "Jazz", tag: "jazz" },
  { id: "classical", name: "Classical", tag: "classical" },
];

export const isStationKind = (value: unknown): value is StationKind => STATION_KINDS.some((kind) => kind.id === value);

/** the genres on Audius to pick from, as Audius spells them */
export const AUDIUS_GENRES = ["Phonk", "Electronic", "Hip-Hop/Rap", "Lo-Fi", "House", "Trap", "Drum & Bass", "Dubstep", "Techno", "Pop", "R&B/Soul", "Ambient"];

/** every song on Audius streams at this */
export const AUDIUS_KBPS = 320;
/** how many songs an answer to a search on Audius holds */
export const AUDIUS_PAGE = 20;

/** what to look a radio station's song up with: its words, without what's only about the recording */
export const searchFor = (song: string): string =>
  song
    .replace(/[([](?:from|feat|ft|with|w\/)[^)\]]*[)\]]/gi, " ")
    .replace(/\s+-\s+/g, " ")
    .replace(/["“”]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** "128" keeps YouTube Music's songs at about 128 kbps, for less data; "best" takes the most it offers */
export type YouTubeQuality = "best" | "128";
