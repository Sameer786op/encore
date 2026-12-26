import { describe, expect, it } from "vitest";
import { dialogFits, tilePlace } from "./officialPlace";

describe("tilePlace", () => {
  it("stands exactly in the place a page keeps for the playing song", () => {
    const spot = { x: 38, y: 78, width: 468.6, height: 264 };
    expect(tilePlace({ width: 1366, height: 768, dock: 92 }, spot, 0)).toEqual({ x: 38, y: 78, width: 469, height: 264, kept: true });
  });

  it("goes to the corner without one, clear of the player and the queue, and never under YouTube's 200 pixels", () => {
    for (const [width, height] of [[1440, 860], [960, 620]]) {
      for (const queue of [0, 372]) {
        const place = tilePlace({ width, height, dock: 92 }, null, queue);
        expect(place.kept).toBe(false);
        expect(Math.min(place.width, place.height)).toBeGreaterThanOrEqual(200);
        expect(place.x).toBeGreaterThanOrEqual(0);
        expect(place.x + place.width).toBeLessThan(width - queue);
        expect(place.y + place.height).toBeLessThan(height - 92);
      }
    }
  });

  it("doesn't squeeze into a place that's too small", () => {
    expect(tilePlace({ width: 1440, height: 860, dock: 92 }, { x: 40, y: 200, width: 300, height: 169 }, 0).kept).toBe(false);
    expect(tilePlace({ width: 1440, height: 860, dock: 92 }, { x: 40, y: 78, width: 420, height: 420 }, 0).kept).toBe(false);
  });
});

describe("dialogFits", () => {
  it("needs room for a wide dialog on the free side", () => {
    const spot = { x: 38, y: 78, width: 469, height: 264 };
    expect(dialogFits({ width: 1366 }, tilePlace({ width: 1366, height: 768, dock: 92 }, spot, 0))).toBe(true);
    expect(dialogFits({ width: 1200 }, tilePlace({ width: 1200, height: 768, dock: 92 }, spot, 0))).toBe(false);
    expect(dialogFits({ width: 1366 }, tilePlace({ width: 1366, height: 768, dock: 92 }, null, 0))).toBe(true);
    expect(dialogFits({ width: 960 }, tilePlace({ width: 960, height: 620, dock: 92 }, null, 0))).toBe(false);
  });
});
