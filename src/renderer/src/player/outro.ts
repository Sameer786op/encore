import type { Shape } from "./waveShape";

// Smart transitions: the next song starts when this one really ends, not a set time before the end
// of the file. Near the end of a song its live loudness is watched (player/waveform.ts samples it
// every 50 ms for the seek bar):
//  - a fade-out, the level falling steadily well below where the song usually sits, starts the
//    crossfade there, so the next song comes in under the fade instead of after it
//  - silence, two seconds of it, moves on at once instead of playing dead air
// A song heard before has its shape kept, so a loud finish still to come is never faded over. A song
// that stops dead has neither, and crossfades at the set time as before.

/** only the end of a song is watched */
export const OUTRO_WINDOW_S = 25;
/** quieter than this is silence */
export const SILENCE_DB = -50;
const SILENCE_FOR_S = 2;
/** a fade-out has fallen at least this far below the song's usual level */
const FADE_DROP_DB = 12;
/** and keeps falling, by at least this much each second for the last two, once already well down */
const FALLING_DB = 1.5;
const FELL_DB = 4;
const WELL_DOWN_DB = 6;
/** a stretch still to come this much louder than now means the song isn't over */
const COMES_BACK_DB = 6;
/** readings are kept this long */
const KEEP_S = 5;

export interface Reading {
  /** seconds into the song */
  at: number;
  db: number;
}

export type OutroMove = "fading" | "silence";

export const rmsToDb = (rms: number) => (rms > 0 ? 20 * Math.log10(rms) : -120);
/** a stretch of the seek bar's shape back to dBFS (waveShape's levelFromRms the other way round) */
const levelToDb = (level: number) => level * 42 - 48;

/** the average loudness of the readings from `from` to `to` seconds into the song, or null with too few */
function windowDb(readings: Reading[], from: number, to: number): number | null {
  let power = 0;
  let count = 0;
  for (const r of readings) {
    if (r.at < from || r.at >= to) continue;
    power += 10 ** (r.db / 10);
    count++;
  }
  return count >= 8 ? 10 * Math.log10(power / count) : null;
}

/** where a song usually sits: a little above the middle of its loudness, so quiet verses don't pull it down */
export function bodyDb(seconds: number[], needed = 20): number | null {
  if (seconds.length < needed) return null;
  const sorted = [...seconds].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length * 0.65)];
}

export interface OutroInput {
  readings: Reading[];
  position: number;
  duration: number;
  /** the song's usual level in dBFS, or null when too little of it was heard */
  body: number | null;
  /** the seek bar's shape from earlier plays, null where never heard */
  shape: Shape | null;
}

/** whether the song is fading out or over, so the next one should start now */
export function decideOutro({ readings, position, duration, body, shape }: OutroInput): OutroMove | null {
  const remaining = duration - position;
  if (!(duration > 0) || remaining > OUTRO_WINDOW_S || remaining < 1) return null;

  const last = readings.filter((r) => r.at > position - SILENCE_FOR_S && r.at <= position);
  const loudestLater = laterPeakDb(shape, position, duration);

  if (last.length >= SILENCE_FOR_S * 14 && last.every((r) => r.db < SILENCE_DB) && last[0].at <= position - SILENCE_FOR_S + 0.2) {
    // a pause before a last chord isn't the end: a song heard before shows it
    return loudestLater !== null && loudestLater > SILENCE_DB + COMES_BACK_DB ? null : "silence";
  }

  if (body === null) return null;
  const now = windowDb(readings, position - 1, position + 0.01);
  const before = windowDb(readings, position - 2, position - 1);
  const earlier = windowDb(readings, position - 3, position - 2);
  if (now === null || before === null || earlier === null) return null;
  // still falling steadily once well down: a song dropped all at once into a quiet break levels off
  const fading = earlier <= body - WELL_DOWN_DB && earlier - before >= FALLING_DB && before - now >= FALLING_DB && earlier - now >= FELL_DB;
  if (!fading || now > body - FADE_DROP_DB) return null;
  if (loudestLater !== null && loudestLater > now + COMES_BACK_DB) return null;
  return "fading";
}

/** the loudest stretch of the kept shape after `position`, in dBFS; null when none of it was heard before */
function laterPeakDb(shape: Shape | null, position: number, duration: number): number | null {
  if (!shape) return null;
  // the stretch after the one playing now, so the fade under way isn't counted
  const from = Math.floor((position / duration) * shape.length) + 2;
  let peak: number | null = null;
  for (let i = from; i < shape.length; i++) {
    const level = shape[i];
    if (level !== null && (peak === null || level > peak)) peak = level;
  }
  return peak === null ? null : levelToDb(peak);
}

// ---- the song being watched ----

interface Watch {
  trackId: string;
  shape: Shape | null;
  readings: Reading[];
  /** the loudness of each whole second heard, by where it is in the song, for the song's usual level */
  seconds: Map<number, number>;
  second: { index: number; power: number; count: number };
}

let watch: Watch | null = null;

/** a new song started: its shape from earlier plays, if it has one */
export function watchSong(trackId: string | null, shape: Shape | null): void {
  watch = trackId ? { trackId, shape: shape && shape.some((v) => v !== null) ? [...shape] : null, readings: [], seconds: new Map(), second: { index: -1, power: 0, count: 0 } } : null;
}

/** a loudness reading of the song playing, `position` seconds in */
export function noteLevel(trackId: string, position: number, rms: number): void {
  if (watch?.trackId !== trackId) return;
  const db = rmsToDb(rms);
  const { readings, second } = watch;
  // a jump (a seek) breaks the run of readings
  const previous = readings[readings.length - 1];
  if (previous && (position < previous.at || position - previous.at > 0.5)) readings.length = 0;
  readings.push({ at: position, db });
  while (readings.length > 0 && readings[0].at < position - KEEP_S) readings.shift();

  const index = Math.floor(position);
  if (index !== second.index) {
    if (second.count > 0) watch.seconds.set(second.index, 10 * Math.log10(second.power / second.count));
    watch.second = { index, power: 0, count: 0 };
  }
  watch.second.power += 10 ** (db / 10);
  watch.second.count++;
}

/** what to do now, for the song playing `position` seconds into its `duration` */
export function outroMove(trackId: string, position: number, duration: number): OutroMove | null {
  if (watch?.trackId !== trackId) return null;
  const heard = [...watch.seconds].filter(([second]) => second < duration - OUTRO_WINDOW_S).map(([, db]) => db);
  const body = bodyDb(heard) ?? shapeBodyDb(watch.shape, duration);
  return decideOutro({ readings: watch.readings, position, duration, body, shape: watch.shape });
}

/** the usual level from the kept shape, for a song joined late this time */
function shapeBodyDb(shape: Shape | null, duration: number): number | null {
  if (!shape || !(duration > 0)) return null;
  const end = Math.floor(((duration - OUTRO_WINDOW_S) / duration) * shape.length);
  const levels = shape.slice(0, Math.max(0, end)).filter((v): v is number => v !== null);
  return bodyDb(levels.map(levelToDb), 12);
}
