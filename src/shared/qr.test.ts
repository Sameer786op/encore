import { describe, expect, it } from "vitest";
import { codewords, errorCodewords, formatBits, qrModules, versionFor } from "./qr";

/** reads a symbol back: the format bits, the mask, the codewords, the error correction and the bytes */
function read(grid: boolean[][]): { mask: number; text: string; checksOk: boolean } {
  const size = grid.length;
  const version = (size - 17) / 4;
  let bits = 0;
  const at = (x: number, y: number) => (grid[y][x] ? 1 : 0);
  // the copy by the top-left finder, bit 0 first (the order it was drawn in)
  const places: [number, number][] = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  places.forEach(([x, y], i) => (bits |= at(x, y) << i));
  const mask = [0, 1, 2, 3, 4, 5, 6, 7].find((m) => formatBits(m) === bits);
  if (mask === undefined) throw new Error("format bits don't match level M");

  // the same function patterns the encoder leaves alone
  const fixed = (x: number, y: number) =>
    x === 6 || y === 6 || (x <= 8 && y <= 8) || (x >= size - 8 && y <= 8) || (x <= 8 && y >= size - 8) || (version >= 2 && Math.abs(x - (size - 7)) <= 2 && Math.abs(y - (size - 7)) <= 2);
  const maskAt = [
    (x: number, y: number) => (x + y) % 2 === 0,
    (_x: number, y: number) => y % 2 === 0,
    (x: number) => x % 3 === 0,
    (x: number, y: number) => (x + y) % 3 === 0,
    (x: number, y: number) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    (x: number, y: number) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x: number, y: number) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (x: number, y: number) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ][mask];
  const stream: number[] = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (!fixed(x, y)) stream.push(at(x, y) ^ (maskAt(x, y) ? 1 : 0));
      }
    }
  }
  const words: number[] = [];
  for (let i = 0; i + 8 <= stream.length; i += 8) words.push(stream.slice(i, i + 8).reduce((v, b) => (v << 1) | b, 0));

  const layout = [null, [1, 10, 16], [1, 16, 28], [1, 26, 44], [2, 18, 32], [2, 24, 43], [4, 16, 27]][version]!;
  const [blocks, ec, perBlock] = layout;
  const data = Array.from({ length: blocks }, () => [] as number[]);
  const checks = Array.from({ length: blocks }, () => [] as number[]);
  let k = 0;
  for (let i = 0; i < perBlock; i++) for (let b = 0; b < blocks; b++) data[b].push(words[k++]);
  for (let i = 0; i < ec; i++) for (let b = 0; b < blocks; b++) checks[b].push(words[k++]);
  const checksOk = data.every((block, b) => errorCodewords(block, ec).every((v, i) => v === checks[b][i]));

  const all = data.flat();
  const bitAt = (i: number) => (all[i >>> 3] >>> (7 - (i & 7))) & 1;
  const take = (from: number, length: number) => {
    let v = 0;
    for (let i = 0; i < length; i++) v = (v << 1) | bitAt(from + i);
    return v;
  };
  expect(take(0, 4)).toBe(0b0100);
  const length = take(4, 8);
  const bytes = Uint8Array.from({ length }, (_, i) => take(12 + i * 8, 8));
  return { mask, text: new TextDecoder().decode(bytes), checksOk };
}

describe("QR codes", () => {
  it("computes Reed–Solomon codewords like the standard's worked example", () => {
    // "HELLO WORLD" at 1-M: its 16 data codewords and their 10 error correction codewords
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
    expect(errorCodewords(data, 10)).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  });

  it("writes the format bits of level M for each mask", () => {
    const table = ["101010000010010", "101000100100101", "101111001111100", "101101101001011", "100010111111001", "100000011001110", "100111110010111", "100101010100000"];
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((m) => formatBits(m).toString(2).padStart(15, "0"))).toEqual(table);
  });

  it("picks the smallest version that fits", () => {
    expect(versionFor(14)).toBe(1);
    expect(versionFor(15)).toBe(2);
    expect(versionFor(62)).toBe(4);
    expect(versionFor(63)).toBe(5);
    expect(versionFor(106)).toBe(6);
    expect(versionFor(107)).toBe(0);
    expect(() => qrModules("x".repeat(107))).toThrow();
  });

  it("pads the data with the standard's alternating bytes", () => {
    const words = codewords(new TextEncoder().encode("A"), 1);
    // mode 0100, length 1, "A" = 0x41, the terminator, then 0xEC 0x11 …
    expect(words.slice(0, 6)).toEqual([0x40, 0x14, 0x10, 0xec, 0x11, 0xec]);
  });

  it("draws the finders, the timing lines and the dark module", () => {
    const grid = qrModules("http://192.168.1.23:51234/AbCdEfGhIjKlMnOpQrSt");
    const size = grid.length;
    expect(size).toBe(33); // version 4
    for (const [ox, oy] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
      for (let i = 0; i < 7; i++) {
        expect(grid[oy][ox + i]).toBe(true);
        expect(grid[oy + 6][ox + i]).toBe(true);
      }
      expect(grid[oy + 1][ox + 1]).toBe(false);
      expect(grid[oy + 3][ox + 3]).toBe(true);
    }
    for (let i = 8; i < size - 8; i++) {
      expect(grid[6][i]).toBe(i % 2 === 0);
      expect(grid[i][6]).toBe(i % 2 === 0);
    }
    expect(grid[size - 8][8]).toBe(true);
  });

  it("reads back to the same text, with valid error correction, at every size", () => {
    for (const text of ["hi", "https://example.com/", "http://192.168.1.23:51234/AbCdEfGhIjKlMnOpQrSt", "http://10.0.0.2:8080/" + "z".repeat(60), "Vyse — ünïcödé ♪"]) {
      const result = read(qrModules(text));
      expect(result.text).toBe(text);
      expect(result.checksOk).toBe(true);
    }
  });
});
