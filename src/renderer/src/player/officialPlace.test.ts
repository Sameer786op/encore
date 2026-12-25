import { describe, expect, it } from "vitest";
import { STRIP, tilePlace } from "./officialPlace";

const tall = (width: number) => (width * 9) / 16 + STRIP;

describe("tilePlace", () => {
  it("stands over the place a page keeps for the playing cover", () => {
    const spot = { x: 40, y: 218, width: 344, height: 344 };
    const place = tilePlace({ width: 1440, height: 860, dock: 100 }, spot, 0, false);
    expect(place).toMatchObject({ side: "left", width: 388, x: 18 });
    expect(place.y + tall(place.width) / 2).toBeCloseTo(spot.y + spot.height / 2, 0);
  });

  it("fits beside a page in the window's usual size", () => {
    // 1320 pixels wide: the page starts 388 in
    const place = tilePlace({ width: 1320, height: 840, dock: 100 }, { x: 49, y: 230, width: 290, height: 290 }, 0, false);
    expect(place).toMatchObject({ side: "left", width: 356 });
    expect(place.x + place.width).toBeLessThanOrEqual(388);
  });

  it("goes to a corner without one, clear of the player and the queue, and never under YouTube's 200 pixels", () => {
    for (const [width, height] of [[1440, 860], [960, 620]]) {
      for (const queue of [0, 372]) {
        for (const fullscreen of [false, true]) {
          const place = tilePlace({ width, height, dock: 100 }, null, queue, fullscreen);
          expect((place.width * 9) / 16).toBeGreaterThanOrEqual(200);
          expect(place.x).toBeGreaterThanOrEqual(0);
          expect(place.x + place.width).toBeLessThanOrEqual(width - queue);
          expect(place.y + tall(place.width)).toBeLessThanOrEqual(height - 100);
        }
      }
    }
  });

  it("doesn't squeeze into a place that's too small", () => {
    expect(tilePlace({ width: 1440, height: 860, dock: 100 }, { x: 40, y: 200, width: 200, height: 200 }, 0, false).side).toBe("right");
  });
});
