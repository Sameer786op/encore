import { describe, expect, it } from "vitest";
import { DEFAULT_SPACE, earLaw, normalizeSpace, ORBIT_SECONDS, rearLaw, TUNING } from "./spatial";

describe("spatial sound", () => {
  it("keeps saved choices it knows and puts anything else back to the default", () => {
    expect(normalizeSpace({ mode: "8d", speed: "fast" })).toEqual({ mode: "8d", speed: "fast" });
    expect(normalizeSpace({ mode: "spatial" })).toEqual({ mode: "spatial", speed: "medium" });
    expect(normalizeSpace({ mode: "both", speed: "slow" })).toEqual({ mode: "both", speed: "slow" });
    expect(normalizeSpace({ mode: "9d", speed: "warp" })).toEqual(DEFAULT_SPACE);
    expect(normalizeSpace(undefined)).toEqual(DEFAULT_SPACE);
    expect(normalizeSpace("8d")).toEqual(DEFAULT_SPACE);
    expect(DEFAULT_SPACE.mode).toBe("off");
  });

  it("goes round faster at each step up", () => {
    expect(ORBIT_SECONDS.slow).toBeGreaterThan(ORBIT_SECONDS.medium);
    expect(ORBIT_SECONDS.medium).toBeGreaterThan(ORBIT_SECONDS.fast);
    expect(ORBIT_SECONDS.fast).toBeGreaterThanOrEqual(4);
  });

  it("leaves 8D's sound exactly as it is straight ahead", () => {
    for (const ear of [-1, 1] as const) expect(earLaw(0, ear)).toEqual({ delay: 0, levelDb: 0, shelfDb: 0 });
    expect(rearLaw(1)).toEqual({ levelDb: 0, shelfDb: 0 });
    expect(rearLaw(0)).toEqual({ levelDb: 0, shelfDb: 0 });
  });

  it("never lifts any part of the sound: on a record mastered to full scale the limiter would take that off the whole song", () => {
    const t = TUNING["8d"];
    expect(t.nearDb).toBe(0);
    expect(t.sideGain).toBeLessThanOrEqual(1);
    for (let x = -1; x <= 1; x += 0.05) for (const ear of [-1, 1] as const) expect(earLaw(x, ear).levelDb).toBeLessThanOrEqual(0);
    for (let a = -1; a <= 1; a += 0.05) expect(rearLaw(a).levelDb).toBeLessThanOrEqual(0);
    // the measured makeups stay small, about a decibel at most
    for (const makeup of [TUNING.spatial.makeup, t.makeup, TUNING.both.makeup]) expect(20 * Math.log10(makeup)).toBeLessThan(1.3);
  });

  it("hears a sound on the right first, and brighter in the right ear while the left one is quieter and darker", () => {
    const t = TUNING["8d"];
    const left = earLaw(1, -1);
    const right = earLaw(1, 1);
    expect(left.delay).toBeCloseTo(t.itd);
    expect(right.delay).toBe(0);
    expect(left.levelDb).toBe(-t.farDb);
    expect(right.levelDb).toBe(t.nearDb);
    expect(left.shelfDb).toBe(-t.farDarkDb);
    expect(right.shelfDb).toBe(t.nearBrightDb);
    // and the same, mirrored, on the left
    expect(earLaw(-1, 1)).toEqual(left);
    expect(earLaw(-1, -1)).toEqual(right);
  });

  it("changes smoothly as the sound moves, with nothing that jumps", () => {
    for (const ear of [-1, 1] as const) {
      for (let x = -1; x < 1; x += 0.01) {
        const a = earLaw(x, ear);
        const b = earLaw(x + 0.01, ear);
        expect(Math.abs(a.levelDb - b.levelDb)).toBeLessThan(0.2);
        expect(Math.abs(a.delay - b.delay)).toBeLessThan(0.00001);
      }
    }
  });

  it("is a little softer and darker behind, and a head is never wider than a millisecond", () => {
    const t = TUNING["8d"];
    expect(rearLaw(-1)).toEqual({ levelDb: -t.rearDipDb, shelfDb: -t.rearDarkDb });
    expect(t.rearDipDb).toBeLessThanOrEqual(3);
    expect(t.itd).toBeLessThan(0.001);
  });
});
