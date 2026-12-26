import { describe, expect, it } from "vitest";
import { flightAt, FLIGHT, floodAt, openingAt, OPENING_END, POUR, splash, Spring, stepAll, stepBead } from "./motion";
import { fillUniforms } from "./painter";

describe("Spring", () => {
  it("settles on its target, however slow the frames", () => {
    for (const dt of [1 / 144, 1 / 60, 0.05]) {
      const s = new Spring(0);
      s.target = 100;
      for (let t = 0; t < 2; t += dt) stepAll([s], dt);
      expect(s.value).toBeCloseTo(100, 1);
      expect(s.settled()).toBe(true);
    }
  });
});

describe("openingAt", () => {
  it("pops up a blob, becomes the logo, then fills the window to its corners and runs away", () => {
    expect(openingAt(0.4, 900)).toMatchObject({ rings: 0, gone: false });
    const logo = openingAt(1.6, 900);
    expect(logo.disc).toBeGreaterThan(100);
    expect(logo).toMatchObject({ rings: 1, gone: false });
    expect(logo.ringsOff).toBeCloseTo(0);
    const full = openingAt(POUR - 0.001, 900);
    expect(full.disc - full.ringsOff).toBeGreaterThan(900);
    expect(openingAt(POUR, 900)).toMatchObject({ gone: true, drained: 0 });
    expect(openingAt(OPENING_END, 900).drained).toBe(1);
  });
  it("starts the flood above the window and ends it below, strands and all", () => {
    for (const height of [620, 1080, 2160]) {
      expect(floodAt(0, height).edge).toBeLessThan(-100);
      const end = floodAt(1, height);
      expect(end.edge - end.strands).toBeGreaterThan(height);
    }
  });
});

describe("flightAt", () => {
  const from = { x: 900, y: 200 };
  const to = { x: 50, y: 800 };
  it("leaves from the click and lands on the cover at its size", () => {
    expect(flightAt(from, to, 76, 0)).toMatchObject({ x: 900, y: 200, half: 0 });
    expect(flightAt(from, to, 76, FLIGHT)).toMatchObject({ x: 50, y: 800, half: 38, round: 0, stretch: [0, 0] });
  });
  it("never leaves the way by much", () => {
    for (let t = 0; t <= FLIGHT; t += 0.02) {
      const at = flightAt(from, to, 76, t);
      expect(at.y).toBeGreaterThan(200 - 100);
      expect(Math.hypot(...at.stretch)).toBeLessThan(1.4);
    }
  });
});

describe("splash", () => {
  it("throws beads that are gone within a second and a half", () => {
    let beads = splash({ x: 0, y: 0 }, 4, 300, { x: 0, y: 40 });
    for (let t = 0; t < 1.5; t += 1 / 60) beads = beads.filter((b) => stepBead(b, 1 / 60));
    expect(beads).toHaveLength(0);
  });
});

describe("fillUniforms", () => {
  it("keeps to the shader's 14 drops and 5 bars", () => {
    const u = new Float32Array(46 * 4);
    const blob = { x: 1, y: 2, w: 3, h: 4, r: 5 };
    expect(fillUniforms(u, { width: 10, height: 20, drops: Array(20).fill(blob), bars: Array(9).fill(blob) }, 2)).toEqual({ drops: 14, bars: 5 });
    expect([...u.slice(0, 3)]).toEqual([10, 20, 2]);
    expect([...u.slice(31 * 4, 31 * 4 + 4)]).toEqual([1, 2, 3, 4]);
    expect(u[45 * 4]).toBe(5);
  });
});
