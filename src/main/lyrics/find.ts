import type { LyricMatch, LyricWord, Lyrics, Track } from "@shared/types";
import { coreTitle, fold, similarity } from "../matching/text";
import { INTERLUDE } from "./lrc";

// Lyric search: type a line you remember and find the song. YouTube Music's song search already
// knows a lot of lyrics, so its best few songs are the candidates; each one's own lyrics are then read
// for the words, and only songs that really hold them come back, with the line itself and where it's
// sung. LRCLIB can't be asked by lyrics, only by title and artist.

/** how many of YouTube Music's songs are read for the line */
const CANDIDATES = 6;
/** at most this many songs come back */
const MAX_MATCHES = 3;
/** a remembered line can run over a line break or two */
const MAX_LINES = 3;
const PER_SONG_MS = 12_000;

/** spellings people type for the same word */
const SAME_WORD: Record<string, string> = {
  cuz: "cause",
  coz: "cause",
  cos: "cause",
  because: "cause",
  bcoz: "cause",
  until: "til",
  u: "you",
  ya: "you",
  ur: "your",
  n: "and",
  tho: "though",
  thru: "through",
  okay: "ok",
};

/** a word as compared: folded, with letters held for emphasis squeezed ("sooo", "shaam" and "sham"
 *  match) and a romanised Hindi word's soft ending dropped ("yeh" and "ye" match) */
export function wordKey(word: string): string {
  const folded = fold(word).replace(/\s+/g, "");
  const squeezed = (SAME_WORD[folded] ?? folded).replace(/(.)\1+/gu, "$1");
  return squeezed.length >= 3 ? squeezed.replace(/([aeiou])h$/, "$1") : squeezed;
}

/** the same word, allowing a typo or a different spelling in longer words */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const short = Math.min(a.length, b.length);
  if (short < 3) return false;
  // "hai" and "hain", "nahi" and "nahin"
  if (Math.abs(a.length - b.length) === 1 && (a.startsWith(b) || b.startsWith(a))) return true;
  if (short < 4) return false;
  return editDistance(a, b, short >= 7 ? 2 : 1) <= (short >= 7 ? 2 : 1);
}

/** Levenshtein distance, giving up once it passes `limit` */
function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, current[j]);
    }
    if (best > limit) return limit + 1;
    previous = current;
  }
  return previous[b.length];
}

/** the query's words, as compared */
export function queryWords(query: string): string[] {
  return query.split(/\s+/).map(wordKey).filter(Boolean);
}

/** reads like a remembered line rather than a name: four words or more */
export function looksLikeLyrics(query: string): boolean {
  return queryWords(query).length >= 4;
}

interface Passage {
  /** first and last line of the passage */
  start: number;
  end: number;
  score: number;
  /** "line:word" for each word of the passage that matched */
  hits: Set<string>;
}

/** the lines that best hold the query's words, in order, or null when no passage holds enough of them */
export function findPassage(lines: string[], query: string): Passage | null {
  const wanted = queryWords(query);
  if (wanted.length < 3) return null;
  // a short line has to be all there; a long one may be remembered a little wrong
  const needed = wanted.length <= 5 ? 0.8 : 0.66;
  const words = lines.map((line) => line.split(/\s+/).map((text, index) => ({ key: wordKey(text), index })).filter((w) => w.key));
  let best: Passage | null = null;
  for (let start = 0; start < lines.length; start++) {
    for (let end = start; end < Math.min(lines.length, start + MAX_LINES); end++) {
      const passage = words.slice(start, end + 1).flatMap((line, offset) => line.map((w) => ({ ...w, line: start + offset })));
      if (passage.length === 0) continue;
      const matched = matchInOrder(wanted, passage.map((w) => w.key));
      const coverage = matched.length / wanted.length;
      if (matched.length < 3 || coverage < needed) continue;
      // the words close together count for more than the same words scattered over the passage
      const spread = matched[matched.length - 1] - matched[0] + 1;
      const score = coverage + 0.1 * (matched.length / spread) - 0.03 * (end - start);
      // a repeated chorus: the first time it's sung wins
      if (!best || score > best.score + 1e-9) {
        best = { start, end, score, hits: new Set(matched.map((i) => `${passage[i].line}:${passage[i].index}`)) };
      }
    }
  }
  return best;
}

/** positions in `passage` of the longest run of `wanted`'s words found in the same order */
function matchInOrder(wanted: string[], passage: string[]): number[] {
  const m = wanted.length;
  const n = passage.length;
  const table = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      table[i][j] = sameWord(wanted[i - 1], passage[j - 1]) ? table[i - 1][j - 1] + 1 : Math.max(table[i - 1][j], table[i][j - 1]);
    }
  }
  const positions: number[] = [];
  for (let i = m, j = n; i > 0 && j > 0; ) {
    if (sameWord(wanted[i - 1], passage[j - 1]) && table[i][j] === table[i - 1][j - 1] + 1) {
      positions.push(j - 1);
      i--;
      j--;
    } else if (table[i - 1][j] >= table[i][j - 1]) i--;
    else j--;
  }
  return positions.reverse();
}

interface Line {
  text: string;
  time: number | null;
}

/** the lyrics as lines with their times, leaving out pauses and section labels like "[Chorus]" */
function linesOf(lyrics: Lyrics): Line[] {
  const raw: Line[] = lyrics.synced ? lyrics.synced.map((l) => ({ text: l.text, time: l.time })) : (lyrics.plain ?? "").split(/\r?\n/).map((text) => ({ text, time: null }));
  return raw.map((l) => ({ ...l, text: l.text.trim() })).filter((l) => l.text && l.text !== INTERLUDE && !/^[[(].*[\])]$/.test(l.text));
}

/** the song's passage for the query, ready to show, or null */
export function matchLyrics(track: Track, lyrics: Lyrics, query: string): (LyricMatch & { score: number }) | null {
  const lines = linesOf(lyrics);
  const passage = findPassage(
    lines.map((l) => l.text),
    query,
  );
  if (!passage) return null;
  const shown: LyricWord[][] = [];
  for (let i = passage.start; i <= passage.end; i++) {
    shown.push(lines[i].text.split(/\s+/).map((text, index) => ({ text, hit: passage.hits.has(`${i}:${index}`) })));
  }
  return {
    track,
    lines: shown,
    before: lines[passage.start - 1]?.text ?? null,
    after: lines[passage.end + 1]?.text ?? null,
    time: lines[passage.start].time,
    score: passage.score,
  };
}

export interface LyricSearchSources {
  searchSongs(query: string): Promise<Track[]>;
  lyrics(track: Track): Promise<Lyrics | null>;
}

function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([promise, new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);
}

export async function findByLyrics(query: string, sources: LyricSearchSources): Promise<LyricMatch[]> {
  if (!looksLikeLyrics(query)) return [];
  const songs = (await sources.searchSongs(query).catch(() => [] as Track[])).slice(0, CANDIDATES);
  const asked = fold(query);
  const found = await Promise.all(
    songs.map(async (track, rank) => {
      // searching a song's name finds the song already; this is for lines that aren't its name
      if (similarity(coreTitle(track.title), asked) >= 0.85) return null;
      const lyrics = await within(
        sources.lyrics(track).catch(() => null),
        PER_SONG_MS,
      );
      const match = lyrics ? matchLyrics(track, lyrics, query) : null;
      return match ? { match, rank } : null;
    }),
  );
  const seen = new Set<string>();
  return found
    .filter((f) => f !== null)
    // the clearer match first; about as clear, YouTube Music's order decides
    .sort((a, b) => Math.round(b.match.score * 20) - Math.round(a.match.score * 20) || a.rank - b.rank)
    .filter(({ match }) => {
      // the same song twice (a remaster, a re-recording) shows once
      const key = `${coreTitle(match.track.title)}|${fold(match.track.artists[0]?.name ?? "")}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_MATCHES)
    .map(({ match: { score: _score, ...match } }) => match);
}
