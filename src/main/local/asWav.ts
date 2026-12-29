import { open, stat, type FileHandle } from "node:fs/promises";
import { extname } from "node:path";
import { AlacDecoder, readAlacConfig, type AlacConfig } from "./alac";

// Lossless files Chromium can't play (Apple Lossless and AIFF) are handed to it as a WAV that's made as it's read: every
// sample is the file's own, and seeking anywhere works, since where each byte of the WAV comes from is known beforehand.

export interface AsWav {
  size: number;
  sampleRate: number;
  bits: number;
  read(start: number, end: number): ReadableStream<Uint8Array>;
}

interface Sound {
  channels: number;
  sampleRate: number;
  bits: number;
  /** all the bytes of sound */
  bytes: number;
  /** the sound's pieces, each `pieceBytes` long but for the last */
  pieceBytes: number;
  piece(file: FileHandle, index: number): Promise<Uint8Array>;
}

const HEADER = 44;

function header({ channels, sampleRate, bits, bytes }: Sound): Uint8Array {
  const view = new DataView(new ArrayBuffer(HEADER));
  const words = (at: number, text: string) => [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  const frame = (channels * bits) / 8;
  words(0, "RIFF");
  view.setUint32(4, HEADER - 8 + bytes, true);
  words(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * frame, true);
  view.setUint16(32, frame, true);
  view.setUint16(34, bits, true);
  words(36, "data");
  view.setUint32(40, bytes, true);
  return new Uint8Array(view.buffer);
}

async function readAt(file: FileHandle, at: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await file.read(buffer, 0, length, at);
  return buffer.subarray(0, bytesRead);
}

// ---- AIFF ----

/** the sample rate, as the 80-bit number AIFF has it in */
function extended(b: Buffer): number {
  const exponent = (b.readUInt16BE(0) & 0x7fff) - 16383;
  return Math.round(b.readUInt32BE(2) * 2 ** (exponent - 31) + b.readUInt32BE(6) * 2 ** (exponent - 63));
}

async function aiff(file: FileHandle, size: number): Promise<Sound | null> {
  const start = await readAt(file, 0, 12);
  const kind = start.toString("latin1", 8, 12);
  if (start.toString("latin1", 0, 4) !== "FORM" || (kind !== "AIFF" && kind !== "AIFC")) return null;
  let format: { channels: number; bits: number; sampleRate: number; swapped: boolean } | null = null;
  let sound: { at: number; bytes: number } | null = null;
  for (let at = 12; at + 8 <= size && !(format && sound); ) {
    const chunk = await readAt(file, at, 8);
    if (chunk.length < 8) break;
    const id = chunk.toString("latin1", 0, 4);
    const length = chunk.readUInt32BE(4);
    if (id === "COMM") {
      const b = await readAt(file, at + 8, Math.min(length, 22));
      const packing = kind === "AIFC" ? b.toString("latin1", 18, 22) : "NONE";
      if (packing !== "NONE" && packing !== "sowt") return null;
      format = { channels: b.readUInt16BE(0), bits: b.readUInt16BE(6), sampleRate: extended(b.subarray(8, 18)), swapped: packing === "NONE" };
    } else if (id === "SSND") {
      const offset = (await readAt(file, at + 8, 4)).readUInt32BE(0);
      sound = { at: at + 16 + offset, bytes: Math.min(length - 8 - offset, size - at - 16 - offset) };
    }
    at += 8 + length + (length % 2);
  }
  if (!format || !sound || ![8, 16, 24, 32].includes(format.bits) || format.channels < 1 || format.channels > 8 || !(format.sampleRate > 0)) return null;
  const { channels, bits, sampleRate, swapped } = format;
  const width = bits / 8;
  const frame = channels * width;
  const pieceBytes = frame * 8192;
  const { at } = sound;
  return {
    channels,
    sampleRate,
    bits,
    bytes: Math.floor(sound.bytes / frame) * frame,
    pieceBytes,
    async piece(from, index) {
      const bytes = await readAt(from, at + index * pieceBytes, pieceBytes);
      if (width === 1) for (let i = 0; i < bytes.length; i++) bytes[i] ^= 0x80;
      else if (swapped) for (let i = 0; i + width <= bytes.length; i += width) bytes.subarray(i, i + width).reverse();
      return bytes;
    },
  };
}

// ---- Apple Lossless in an MP4 ----

interface Box {
  type: string;
  body: Buffer;
}

function boxes(data: Buffer): Box[] {
  const out: Box[] = [];
  for (let at = 0; at + 8 <= data.length; ) {
    let size = data.readUInt32BE(at);
    let head = 8;
    if (size === 1 && at + 16 <= data.length) {
      size = Number(data.readBigUInt64BE(at + 8));
      head = 16;
    } else if (size === 0) size = data.length - at;
    if (size < head || at + size > data.length) break;
    out.push({ type: data.toString("latin1", at + 4, at + 8), body: data.subarray(at + head, at + size) });
    at += size;
  }
  return out;
}

const inside = (data: Buffer, ...path: string[]): Buffer | null =>
  path.reduce<Buffer | null>((within, type) => (within && boxes(within).find((b) => b.type === type)?.body) ?? null, data);

/** the part of an MP4 that says where everything is; it can be at either end */
async function movie(file: FileHandle, size: number): Promise<Buffer | null> {
  for (let at = 0; at + 8 <= size; ) {
    const head = await readAt(file, at, 16);
    if (head.length < 8) return null;
    let length = head.readUInt32BE(0);
    let skip = 8;
    if (length === 1 && head.length === 16) {
      length = Number(head.readBigUInt64BE(8));
      skip = 16;
    } else if (length === 0) length = size - at;
    if (length < skip) return null;
    if (head.toString("latin1", 4, 8) === "moov") return length > 64 * 1024 * 1024 ? null : readAt(file, at + skip, length - skip);
    at += length;
  }
  return null;
}

/** where each packet is, from the MP4's tables */
function packets(table: Buffer): { at: number; size: number }[] | null {
  const [stsz, stsc] = [inside(table, "stsz"), inside(table, "stsc")];
  const [stco, co64] = [inside(table, "stco"), inside(table, "co64")];
  if (!stsz || !stsc || (!stco && !co64)) return null;
  const same = stsz.readUInt32BE(4);
  const count = stsz.readUInt32BE(8);
  const chunks = (stco ?? co64!).readUInt32BE(4);
  const chunkAt = (i: number) => (stco ? stco.readUInt32BE(8 + i * 4) : Number(co64!.readBigUInt64BE(8 + i * 8)));
  const runs = Array.from({ length: stsc.readUInt32BE(4) }, (_, i) => ({ first: stsc.readUInt32BE(8 + i * 12) - 1, each: stsc.readUInt32BE(12 + i * 12) }));
  const out: { at: number; size: number }[] = [];
  let run = 0;
  for (let chunk = 0; chunk < chunks && out.length < count; chunk++) {
    while (run + 1 < runs.length && runs[run + 1].first <= chunk) run++;
    let at = chunkAt(chunk);
    for (let i = 0; i < runs[run].each && out.length < count; i++) {
      const size = same || stsz.readUInt32BE(12 + out.length * 4);
      out.push({ at, size });
      at += size;
    }
  }
  return out;
}

async function appleLossless(file: FileHandle, size: number): Promise<Sound | null> {
  const moov = await movie(file, size);
  if (!moov) return null;
  for (const { type, body } of boxes(moov)) {
    if (type !== "trak") continue;
    const table = inside(body, "mdia", "minf", "stbl");
    const described = table && inside(table, "stsd");
    // after 8 bytes of its own, the description is a box called "alac" with the settings in another of that name
    const [entry] = described ? boxes(described.subarray(8)) : [];
    if (!table || entry?.type !== "alac") continue;
    const cookie = inside(entry.body.subarray(28), "alac");
    const config: AlacConfig | null = cookie && readAlacConfig(cookie.subarray(4));
    const list = packets(table);
    const stts = inside(table, "stts");
    if (!config || !list?.length || !stts) return null;
    const samples = Array.from({ length: stts.readUInt32BE(4) }, (_, i) => stts.readUInt32BE(8 + i * 8) * stts.readUInt32BE(12 + i * 8)).reduce((a, b) => a + b, 0);
    const decoder = new AlacDecoder(config);
    const frame = config.channels * decoder.sampleBytes;
    return {
      channels: config.channels,
      sampleRate: config.sampleRate,
      bits: decoder.sampleBytes * 8,
      bytes: samples * frame,
      pieceBytes: config.frameLength * frame,
      piece: async (from, index) => decoder.decode(await readAt(from, list[index].at, list[index].size)),
    };
  }
  return null;
}

// ---- both ----

const kept = new Map<string, Promise<Sound | null>>();

async function look(path: string, size: number): Promise<Sound | null> {
  const file = await open(path);
  try {
    return /^\.aif[fc]?$/i.test(extname(path)) ? await aiff(file, size) : await appleLossless(file, size);
  } finally {
    await file.close();
  }
}

/** the file as a WAV when Chromium can't play it as it is; null for all the others */
export async function asWav(path: string): Promise<AsWav | null> {
  if (!/^\.(m4a|mp4|aif|aiff|aifc)$/i.test(extname(path))) return null;
  const { size, mtimeMs } = await stat(path);
  const key = `${path}|${size}|${mtimeMs}`;
  let looked = kept.get(key);
  if (!looked) {
    looked = look(path, size);
    looked.catch(() => kept.delete(key));
    kept.set(key, looked);
    if (kept.size > 8) kept.delete(kept.keys().next().value!);
  }
  const sound = await looked;
  if (!sound) return null;
  const top = header(sound);
  return {
    size: HEADER + sound.bytes,
    sampleRate: sound.sampleRate,
    bits: sound.bits,
    read(start, end) {
      let at = start;
      let file: FileHandle | null = null;
      const close = async () => {
        await file?.close();
        file = null;
      };
      return new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            if (at < HEADER) {
              const upTo = Math.min(HEADER, end + 1);
              controller.enqueue(top.slice(at, upTo));
              at = upTo;
            } else {
              file ??= await open(path);
              const index = Math.floor((at - HEADER) / sound.pieceBytes);
              const from = at - HEADER - index * sound.pieceBytes;
              const bytes = (await sound.piece(file, index)).subarray(from, from + end + 1 - at);
              if (bytes.length === 0) throw new Error("The file ends early");
              controller.enqueue(new Uint8Array(bytes));
              at += bytes.length;
            }
            if (at > end) {
              await close();
              controller.close();
            }
          } catch (error) {
            await close();
            controller.error(error);
          }
        },
        cancel: close,
      });
    },
  };
}
