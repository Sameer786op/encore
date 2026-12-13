import { describe, expect, it } from "vitest";
import { encodeIco } from "./ico";

const fakePng = (n: number) => new Uint8Array(n).fill(n % 251);

describe("encodeIco", () => {
  it("writes a header, an entry per size from small to big, then the pictures", () => {
    const ico = encodeIco([
      { size: 256, png: fakePng(40) },
      { size: 16, png: fakePng(10) },
      { size: 32, png: fakePng(20) },
    ]);
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBe(3);
    const entry = (i: number) => {
      const at = 6 + i * 16;
      return { w: ico.readUInt8(at), h: ico.readUInt8(at + 1), bpp: ico.readUInt16LE(at + 6), bytes: ico.readUInt32LE(at + 8), offset: ico.readUInt32LE(at + 12) };
    };
    expect(entry(0)).toEqual({ w: 16, h: 16, bpp: 32, bytes: 10, offset: 54 });
    expect(entry(1)).toEqual({ w: 32, h: 32, bpp: 32, bytes: 20, offset: 64 });
    // 256 is written as 0
    expect(entry(2)).toEqual({ w: 0, h: 0, bpp: 32, bytes: 40, offset: 84 });
    expect(ico.length).toBe(124);
    expect([...ico.subarray(64, 84)]).toEqual([...fakePng(20)]);
  });

  it("refuses sizes Windows can't hold, and an empty icon", () => {
    expect(() => encodeIco([])).toThrow();
    expect(() => encodeIco([{ size: 512, png: fakePng(4) }])).toThrow();
  });
});
