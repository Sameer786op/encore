import { createHash } from "node:crypto";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AlacDecoder, readAlacConfig } from "./alac";
import { asWav, type AsWav } from "./asWav";
import { fileQuality } from "./local";

// Made-up tones with a little noise, stored by ffmpeg, and the SHA-256 of what ffmpeg reads back from them
const at = (name: string) => join(import.meta.dirname, "fixtures", name);
const FILES: [name: string, channels: number, rate: number, bits: number, sha: string][] = [
  ["cd.m4a", 2, 44100, 16, "aaebdd46a1de759edbe8549acf8d5cc92b0feff53ada2b85fa599d2c924b2062"],
  ["mono.m4a", 1, 48000, 16, "a8a8324e95a0d4c051991f2699bbaa11b2c0b4de6d0e6deefbef09d088f4621f"],
  ["hires.m4a", 2, 96000, 24, "c9892c6bf8e9996e24f39175d8d231df3a8789c4fd9a79a915f9b98c0280fb00"],
  ["hires.aiff", 2, 48000, 24, "a46b6c139a5ba198b39665275bf5c1d4ec91edf1b8182798970e096620096f0b"],
];

const bytes = async (wav: AsWav, start = 0, end = wav.size - 1) => Buffer.from(await new Response(wav.read(start, end)).arrayBuffer());

describe("lossless files Chromium can't play", () => {
  it.each(FILES)("%s comes out with every sample its own", async (name, channels, rate, bits, sha) => {
    const wav = (await asWav(at(name)))!;
    const all = await bytes(wav);
    expect(all.length).toBe(wav.size);
    expect([all.toString("latin1", 0, 4), all.toString("latin1", 8, 16), all.toString("latin1", 36, 40)]).toEqual(["RIFF", "WAVEfmt ", "data"]);
    expect([all.readUInt16LE(22), all.readUInt32LE(24), all.readUInt16LE(34), all.readUInt32LE(40)]).toEqual([channels, rate, bits, all.length - 44]);
    expect(createHash("sha256").update(all.subarray(44)).digest("hex")).toBe(sha);
  });

  it("can be read from anywhere, as seeking does", async () => {
    const wav = (await asWav(at("hires.m4a")))!;
    const all = await bytes(wav);
    for (const [start, end] of [[0, 0], [10, 60], [43, 44], [24_620, 24_640], [30_001, wav.size - 1], [wav.size - 5, wav.size - 1]]) {
      expect((await bytes(wav, start, end)).equals(all.subarray(start, end + 1))).toBe(true);
    }
  });

  it("leaves the files Chromium plays alone", async () => {
    expect(await asWav("song.flac")).toBeNull();
    expect(await asWav("song.mp3")).toBeNull();
  });

  it("says so when a packet is damaged, rather than play noise for ever", () => {
    const cookie = new Uint8Array(24);
    const view = new DataView(cookie.buffer);
    view.setUint32(0, 4096);
    cookie.set([0, 16, 40, 10, 14, 2], 4);
    view.setUint32(20, 44100);
    const decoder = new AlacDecoder(readAlacConfig(cookie)!);
    expect(() => decoder.decode(new Uint8Array(4))).toThrow();
    expect(() => decoder.decode(new Uint8Array(40).fill(255))).toThrow();
    expect(readAlacConfig(new Uint8Array(10))).toBeNull();
  });
});

describe("what a file says it plays at", () => {
  it("knows a hi-res Apple Lossless file's real rate, which its MP4 has no room for", async () => {
    expect(await fileQuality(at("hires.m4a"))).toMatchObject({ codec: "alac", sampleRate: 96_000, bits: 24, lossless: true });
    expect(await fileQuality(at("hires.aiff"))).toMatchObject({ codec: "aiff", sampleRate: 48_000, bits: 24, lossless: true });
  });
});
