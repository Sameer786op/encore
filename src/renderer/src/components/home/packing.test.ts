import { describe, expect, it } from "vitest";
import { packWall, wallColumns, wallOrder, type WallTile } from "./packing";

const TILES: (WallTile | null)[] = [{ key: "song", w: 2, h: 2 }, null, { key: "mix", w: 2, h: 1 }, { key: "artist", w: 1, h: 2 }, null, { key: "minutes", w: 1, h: 1 }, { key: "mood", w: 2, h: 1 }, null, { key: "week", w: 2, h: 1 }];

function cells(columns: number, available: number) {
  const { placed, gaps, rows } = packWall(TILES, columns, 6, available);
  const count = new Map<string, number>();
  const mark = (x: number, y: number) => count.set(`${x},${y}`, (count.get(`${x},${y}`) ?? 0) + 1);
  for (const p of placed) for (let y = p.y; y < p.y + p.h; y++) for (let x = p.x; x < p.x + p.w; x++) mark(x, y);
  for (const g of gaps) mark(g.x, g.y);
  return { count, rows, placed, gaps };
}

describe("packWall", () => {
  it("fills a whole rectangle at every width, with nothing on top of anything else", () => {
    for (let columns = 4; columns <= 9; columns++) {
      const { count, rows, placed, gaps } = cells(columns, 60);
      expect(count.size, `${columns} columns`).toBe(columns * rows);
      expect(Math.max(...count.values())).toBe(1);
      expect(placed).toHaveLength(6);
      expect(gaps.length).toBeGreaterThanOrEqual(6);
      expect(placed.every((p) => p.x + p.w <= columns)).toBe(true);
    }
  });
  it("puts the first tile in the corner", () => expect(cells(6, 60).placed[0]).toMatchObject({ x: 0, y: 0, w: 2, h: 2 }));
  it("uses no more covers than there are", () => expect(cells(6, 2).gaps).toHaveLength(2));
  it("works with nothing to show", () => expect(packWall([], 6, 6, 0)).toEqual({ placed: [], gaps: [], rows: 0 }));
});

describe("wallColumns", () => {
  it("follows the width between 4 and 9", () => expect([300, 720, 1180, 5000].map(wallColumns)).toEqual([4, 4, 7, 9]));
});

describe("wallOrder", () => {
  const songs = ["a", "b", "c", "d"].map((id) => ({ id }));
  const ids = (list: { id: string }[]) => list.map((t) => t.id).join("");
  it("swaps a song on the wall with the big tile", () => expect(ids(wallOrder(songs, { id: "c" }, 4))).toBe("cbad"));
  it("brings in a song from elsewhere and lets the last go", () => expect(ids(wallOrder(songs, { id: "x" }, 4))).toBe("xabc"));
  it("keeps still when the big tile is already playing", () => expect(ids(wallOrder(songs, { id: "a" }, 4))).toBe("abcd"));
  it("shows the list as it is with nothing playing", () => expect(ids(wallOrder(songs, null, 3))).toBe("abc"));
});
