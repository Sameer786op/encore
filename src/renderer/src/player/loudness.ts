import { mediaUrl, type Track } from "@shared/types";

// How loud a song really is, for sources that don't say it, so volume levelling works for them too. A song on Audius is
// measured from three short pieces of it, the way loudness is measured for broadcasting (ITU-R BS.1770); a station can only
// be listened to as it plays (liveMeter.ts). What was found is kept, so it's right from the first second next time.

/** the loudness YouTube brings songs to; the levels of songs are given against it */
export const YOUTUBE_LUFS = -14;
const RATE = 48_000;
/** a block of 0.4 s, with the next one starting a quarter of the way through it */
const BLOCK = RATE * 0.4;
const STEP = BLOCK / 4;

/** a filter with two poles, run over the samples */
function filtered(x: Float32Array, b: [number, number, number], a: [number, number]): Float32Array {
  const y = new Float32Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b[0] * x[i] + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}

/** what the ear makes of it: the standard's two filters, for 48 kHz */
const heard = (x: Float32Array) =>
  filtered(filtered(x, [1.53512485958697, -2.69169618940638, 1.19839281085285], [-1.69065929318241, 0.73248077421585]), [1, -2, 1], [-1.99004745483398, 0.99007225036621]);

const toLufs = (power: number) => -0.691 + 10 * Math.log10(power);

/** the loudness of sound at 48 kHz, one array a channel, leaving out silence and passages far quieter than the rest */
export function loudnessOf(pieces: Float32Array[][]): number | null {
  const blocks: number[] = [];
  for (const channels of pieces) {
    const ears = channels.map(heard);
    for (let from = 0; from + BLOCK <= (ears[0]?.length ?? 0); from += STEP) {
      let power = 0;
      for (const ear of ears) {
        let sum = 0;
        for (let i = from; i < from + BLOCK; i++) sum += ear[i] * ear[i];
        power += sum / BLOCK;
      }
      if (power > 0 && toLufs(power) > -70) blocks.push(power);
    }
  }
  if (blocks.length < 4) return null;
  const mean = (list: number[]) => list.reduce((sum, p) => sum + p, 0) / list.length;
  const gate = mean(blocks) / 10;
  return toLufs(mean(blocks.filter((p) => p > gate)));
}

// ---- kept ----

const STORAGE_KEY = "encore.loudness.v1";
const KEEP = 600;
let kept: Map<string, number> | null = null;

function known(): Map<string, number> {
  if (kept) return kept;
  kept = new Map();
  try {
    for (const [id, db] of Object.entries(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Record<string, unknown>)) if (typeof db === "number") kept.set(id, db);
  } catch {
    // a damaged copy only means measuring again
  }
  return kept;
}

/** how loud a song or station was found to be, in dB against YouTube's reference level */
export const knownLoudness = (id: string): number | undefined => known().get(id);

export function keepLoudness(id: string, db: number): void {
  const map = known();
  map.delete(id);
  map.set(id, Math.round(db * 10) / 10);
  while (map.size > KEEP) map.delete(map.keys().next().value!);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(map)));
  } catch {
    // measured again next time
  }
}

// ---- measuring a song on Audius ----

/** where in the song to listen, and how much: about five seconds each at 320 kbps */
const PLACES = [0.22, 0.48, 0.74];
const PIECE = 200 * 1024;

async function piece(url: string, from: number, to: number): Promise<{ bytes: ArrayBuffer; total: number } | null> {
  const answer = await fetch(url, { headers: { range: `bytes=${from}-${to}` } });
  const total = Number(answer.headers.get("content-range")?.split("/")[1] ?? 0);
  return answer.status === 206 && total ? { bytes: await answer.arrayBuffer(), total } : null;
}

const measuring = new Map<string, Promise<number | null>>();

/** how loud a song is in dB against YouTube's reference level, or null when it can't be told */
export function measureLoudness(track: Track): Promise<number | null> {
  const before = knownLoudness(track.id);
  if (before !== undefined) return Promise.resolve(before);
  let under = measuring.get(track.id);
  if (!under) {
    under = measure(track)
      .catch(() => null)
      .finally(() => measuring.delete(track.id));
    measuring.set(track.id, under);
  }
  return under;
}

async function measure(track: Track): Promise<number | null> {
  const url = mediaUrl(track);
  const start = await piece(url, 0, 1);
  if (!start) return null;
  const { total } = start;
  // an offline context decodes at its own rate, the one the filters are for
  const ctx = new OfflineAudioContext(2, 1, RATE);
  const pieces: Float32Array[][] = [];
  for (const place of PLACES) {
    const from = Math.floor(total * place);
    const found = await piece(url, from, Math.min(total - 1, from + PIECE - 1));
    const sound = found && (await ctx.decodeAudioData(found.bytes).catch(() => null));
    // one channel sounds from both speakers
    if (sound) pieces.push(sound.numberOfChannels > 1 ? [sound.getChannelData(0), sound.getChannelData(1)] : [sound.getChannelData(0), sound.getChannelData(0)]);
  }
  const lufs = loudnessOf(pieces);
  if (lufs === null) return null;
  keepLoudness(track.id, lufs - YOUTUBE_LUFS);
  return knownLoudness(track.id) ?? null;
}
