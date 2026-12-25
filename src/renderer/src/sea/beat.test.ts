import { describe, expect, it } from "vitest";
import { BeatFinder } from "./beat";

/** a kick drum `bpm` times a minute between two loudnesses, seen 60 times a second */
function kicks(bpm: number, quiet: number, loud: number, seconds = 12): number {
  const finder = new BeatFinder();
  let found = 0;
  for (let i = 0; i < seconds * 60; i++) {
    const beat = ((i / 60) * bpm) / 60;
    const level = quiet + (loud - quiet) * Math.exp(-(beat % 1) * 5);
    // the first seconds are for learning the song
    if (finder.feed(level, 1 / 60).kick > 0 && i > 240) found++;
  }
  return found;
}

describe("BeatFinder", () => {
  it("finds every kick of a loud song and a soft one", () => {
    const beats = (12 - 4) * (126 / 60);
    for (const [quiet, loud] of [[0.4, 0.9], [0.2, 0.42]]) expect(Math.abs(kicks(126, quiet, loud) - beats)).toBeLessThanOrEqual(2);
  });
  it("doesn't invent kicks in a steady tone or in silence", () => {
    expect(kicks(126, 0.6, 0.6)).toBe(0);
    expect(kicks(126, 0, 0)).toBe(0);
  });
  it("keeps its swell between 0 and 1", () => {
    const finder = new BeatFinder();
    for (const level of [0, 1, 0.2, 0.9, 0, 0.5]) {
      const { swell } = finder.feed(level, 0.016);
      expect(swell).toBeGreaterThanOrEqual(0);
      expect(swell).toBeLessThanOrEqual(1);
    }
  });
});
