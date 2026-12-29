// Apple Lossless, which Chromium can't decode: from Apple's open description of the format (the ALAC reference code is
// under the Apache licence), for one or two channels at 16 to 32 bits. Each packet decodes on its own.

export interface AlacConfig {
  /** samples in a packet, for each channel */
  frameLength: number;
  bits: number;
  /** how the sizes of the numbers adapt: history to begin with, how fast it changes, and the longest */
  history: number;
  historyMult: number;
  limit: number;
  channels: number;
  sampleRate: number;
}

/** the settings a file starts with, or null when it isn't one we can play */
export function readAlacConfig(cookie: Uint8Array): AlacConfig | null {
  if (cookie.byteLength < 24) return null;
  const view = new DataView(cookie.buffer, cookie.byteOffset, cookie.byteLength);
  const config: AlacConfig = {
    frameLength: view.getUint32(0),
    bits: view.getUint8(5),
    historyMult: view.getUint8(6),
    history: view.getUint8(7),
    limit: view.getUint8(8),
    channels: view.getUint8(9),
    sampleRate: view.getUint32(20),
  };
  const fine = [16, 20, 24, 32].includes(config.bits) && (config.channels === 1 || config.channels === 2) && config.frameLength > 0 && config.frameLength <= 16384 && config.sampleRate > 0;
  return fine ? config : null;
}

class Bits {
  private at = 0;
  constructor(private readonly data: Uint8Array) {}

  /** up to 25 bits from here, without moving on; past the end there are zeros */
  private look(count: number): number {
    const byte = this.at >> 3;
    const d = this.data;
    const word = (((d[byte] ?? 0) << 24) | ((d[byte + 1] ?? 0) << 16) | ((d[byte + 2] ?? 0) << 8) | (d[byte + 3] ?? 0)) >>> 0;
    return ((word << (this.at & 7)) >>> 0) >>> (32 - count);
  }

  read(count: number): number {
    if (count === 0) return 0;
    if (count > 24) return this.read(count - 16) * 65536 + this.read(16);
    const value = this.look(count);
    this.at += count;
    return value;
  }

  readSigned(count: number): number {
    const value = this.read(count);
    return count === 32 ? value | 0 : (value << (32 - count)) >> (32 - count);
  }

  /** how many ones come before the next zero, nine at most (the zero goes with them when there are fewer) */
  ones(): number {
    let n = 0;
    while (n < 9 && this.read(1) === 1) n++;
    return n;
  }

  peek(count: number): number {
    return this.look(count);
  }

  skip(count: number): void {
    this.at += count;
  }

  get over(): boolean {
    return this.at > this.data.byteLength * 8;
  }
}

const log2 = (n: number) => 31 - Math.clz32(n);

export class AlacDecoder {
  private readonly out: Int32Array[];
  private readonly errors: Int32Array;
  private readonly low: Int32Array[];

  constructor(readonly config: AlacConfig) {
    const channels = () => Array.from({ length: config.channels }, () => new Int32Array(config.frameLength));
    this.out = channels();
    this.low = channels();
    this.errors = new Int32Array(config.frameLength);
  }

  /** bytes for one sample of one channel in what `decode` gives: 20-bit sound comes as 24 */
  get sampleBytes(): number {
    return Math.ceil(this.config.bits / 8);
  }

  /** a packet's sound, the channels by turns, lowest byte first; throws when it's damaged */
  decode(packet: Uint8Array): Uint8Array<ArrayBuffer> {
    const bits = new Bits(packet);
    let done = 0;
    let samples = 0;
    while (done < this.config.channels) {
      const kind = bits.read(3);
      // 0 is one channel and 1 is two; the others carry no sound of ours
      if (kind === 7) break;
      if (kind > 1) throw new Error(`ALAC: unexpected part ${kind}`);
      const count = kind + 1;
      if (done + count > this.config.channels) throw new Error("ALAC: too many channels");
      samples = this.element(bits, done, count);
      done += count;
    }
    if (done < this.config.channels || bits.over) throw new Error("ALAC: a packet is cut short");
    return this.interleave(samples);
  }

  private element(bits: Bits, first: number, count: number): number {
    const { bits: depth, frameLength, historyMult } = this.config;
    bits.skip(16);
    const sized = bits.read(1) === 1;
    const lowBits = bits.read(2) * 8;
    const packed = bits.read(1) === 0;
    const samples = sized ? bits.read(32) : frameLength;
    if (samples > frameLength) throw new Error("ALAC: a packet is too long");
    if (!packed) {
      for (let i = 0; i < samples; i++) for (let c = 0; c < count; c++) this.out[first + c][i] = bits.readSigned(depth);
      return samples;
    }
    const width = depth - lowBits + count - 1;
    if (width > 32) throw new Error("ALAC: samples are too wide");
    const shift = bits.read(8);
    const weight = bits.read(8);
    const ways: { mode: number; quant: number; mult: number; coefs: Int32Array }[] = [];
    for (let c = 0; c < count; c++) {
      const mode = bits.read(4);
      const quant = bits.read(4);
      const mult = bits.read(3);
      const order = bits.read(5);
      const coefs = new Int32Array(order);
      for (let i = order - 1; i >= 0; i--) coefs[i] = bits.readSigned(16);
      ways.push({ mode, quant, mult, coefs });
    }
    if (lowBits > 0) for (let i = 0; i < samples; i++) for (let c = 0; c < count; c++) this.low[first + c][i] = bits.read(lowBits);
    for (let c = 0; c < count; c++) {
      const way = ways[c];
      this.numbers(bits, samples, width, Math.floor((way.mult * historyMult) / 4));
      if (way.mode === 15) predict(this.errors, this.errors, samples, width, new Int32Array(31), 0);
      predict(this.errors, this.out[first + c], samples, width, way.coefs, way.quant);
    }
    // two channels are kept as one and what the other differs by
    if (count === 2 && weight !== 0) {
      const [left, right] = [this.out[first], this.out[first + 1]];
      for (let i = 0; i < samples; i++) {
        const a = (left[i] - (Math.imul(right[i], weight) >> shift)) | 0;
        left[i] = (right[i] + a) | 0;
        right[i] = a;
      }
    }
    if (lowBits > 0) for (let c = 0; c < count; c++) for (let i = 0; i < samples; i++) this.out[first + c][i] = (this.out[first + c][i] << lowBits) | this.low[first + c][i];
    return samples;
  }

  /** how far each sample is from what was predicted: small numbers take few bits, and runs of nothing hardly any */
  private numbers(bits: Bits, samples: number, width: number, mult: number): void {
    const { limit } = this.config;
    const out = this.errors;
    let history = this.config.history;
    let sign = 0;
    for (let i = 0; i < samples; i++) {
      const x = scalar(bits, Math.min(log2((history >> 9) + 3), limit), width) + sign;
      sign = 0;
      out[i] = x % 2 === 0 ? x / 2 : -(x + 1) / 2;
      history = x > 0xffff ? 0xffff : history + x * mult - ((history * mult) >> 9);
      if (history < 128 && i + 1 < samples) {
        const run = scalar(bits, Math.min(7 - log2(Math.max(1, history)) + ((history + 16) >> 6), limit), 16);
        const zeros = Math.min(run, samples - i - 1);
        out.fill(0, i + 1, i + 1 + zeros);
        i += zeros;
        if (run <= 0xffff) sign = 1;
        history = 0;
      }
    }
  }

  private interleave(samples: number): Uint8Array<ArrayBuffer> {
    const { channels, bits } = this.config;
    const size = this.sampleBytes;
    // 20-bit sound sits at the top of its 24
    const up = size * 8 - bits;
    const bytes = new Uint8Array(samples * channels * size);
    let at = 0;
    for (let i = 0; i < samples; i++) {
      for (let c = 0; c < channels; c++) {
        const v = this.out[c][i] << up;
        for (let b = 0; b < size; b++) bytes[at++] = v >> (b * 8);
      }
    }
    return bytes;
  }
}

function scalar(bits: Bits, k: number, width: number): number {
  const ones = bits.ones();
  if (ones > 8) return bits.read(width);
  if (k <= 1) return ones;
  const extra = bits.peek(k);
  const x = ones * ((1 << k) - 1);
  if (extra > 1) {
    bits.skip(k);
    return x + extra - 1;
  }
  bits.skip(k - 1);
  return x;
}

/** turns the differences into samples; the prediction learns from each one as it goes */
function predict(errors: Int32Array, out: Int32Array, samples: number, width: number, coefs: Int32Array, quant: number): void {
  const spare = 32 - width;
  const fit = (n: number) => (n << spare) >> spare;
  const order = coefs.length;
  out[0] = errors[0];
  if (order === 0) {
    if (out !== errors) out.set(errors.subarray(1, samples), 1);
    return;
  }
  const warm = order === 31 ? samples : Math.min(order + 1, samples);
  for (let i = 1; i < warm; i++) out[i] = fit(out[i - 1] + errors[i]);
  const half = quant > 0 ? 1 << (quant - 1) : 0;
  for (let i = warm; i < samples; i++) {
    const base = out[i - order - 1];
    let sum = 0;
    for (let j = 0; j < order; j++) sum = (sum + Math.imul(out[i - order + j] - base, coefs[j])) | 0;
    let error = errors[i];
    out[i] = fit(((sum + half) >> quant) + base + error);
    const way = Math.sign(error);
    for (let j = 0; j < order && error * way > 0; j++) {
      const difference = base - out[i - order + j];
      const sign = Math.sign(difference) * way;
      coefs[j] -= sign;
      error -= ((difference * sign) >> quant) * (j + 1);
    }
  }
}
