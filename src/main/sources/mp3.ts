// What an MP3 says about itself in the header of its frames: how many kbps it really has.

const KBPS_1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
/** MPEG 2 and 2.5, for the lower sample rates */
const KBPS_2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const RATES = [44100, 48000, 32000];

export interface Mp3Frame {
  kbps: number;
  sampleRate: number;
  /** where the frame starts, and how long it is */
  at: number;
  bytes: number;
}

function frameAt(bytes: Uint8Array, at: number): Mp3Frame | null {
  // eleven bits set, layer III
  if (at + 4 > bytes.length || bytes[at] !== 0xff || (bytes[at + 1] & 0xe6) !== 0xe2) return null;
  const version = (bytes[at + 1] >> 3) & 3;
  if (version === 1) return null;
  const kbps = (version === 3 ? KBPS_1 : KBPS_2)[bytes[at + 2] >> 4];
  const rate = RATES[(bytes[at + 2] >> 2) & 3];
  if (!kbps || !rate) return null;
  const sampleRate = version === 3 ? rate : version === 2 ? rate / 2 : rate / 4;
  const padding = (bytes[at + 2] >> 1) & 1;
  return { kbps, sampleRate, at, bytes: Math.floor(((version === 3 ? 144 : 72) * kbps * 1000) / sampleRate) + padding };
}

/** the first frame that another one follows, since the start of one turns up in the sound itself too */
export function firstFrame(bytes: Uint8Array, from = 0): Mp3Frame | null {
  for (let at = from; at + 4 <= bytes.length; at++) {
    const frame = frameAt(bytes, at);
    if (!frame) continue;
    if (at + frame.bytes + 4 > bytes.length) return frame;
    if (frameAt(bytes, at + frame.bytes)) return frame;
  }
  return null;
}

/** how long the tag at the very start is (the song's name, often its cover), or 0 without one */
export function tagLength(bytes: Uint8Array): number {
  if (bytes.length < 10 || bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return 0;
  return 10 + ((bytes[6] & 127) << 21) + ((bytes[7] & 127) << 14) + ((bytes[8] & 127) << 7) + (bytes[9] & 127);
}
