import { describe, expect, it } from "vitest";
import { decideOutro, noteLevel, outroMove, watchSong, type OutroMove } from "./outro";
import { BUCKETS, emptyShape, levelFromRms, type Shape } from "./waveShape";

const rms = (db: number) => (db <= -119 ? 0 : 10 ** (db / 20));
/** music isn't steady: a few dB of wobble, the same every run */
const wobble = (t: number) => 2.5 * Math.sin(t * 7.3) + 1.5 * Math.sin(t * 2.1 + 1);

/** plays a song through the watcher; returns the first move and when it came */
function play(duration: number, level: (t: number) => number, options: { shape?: Shape; from?: number } = {}): { move: OutroMove | null; at: number | null } {
  const id = `song-${Math.random()}`;
  watchSong(id, options.shape ?? null);
  for (let step = Math.round((options.from ?? 0) * 20); step <= duration * 20; step++) {
    const t = step / 20;
    const db = level(t);
    noteLevel(id, t, rms(db <= -119 ? db : db + wobble(t)));
    if (step % 5 === 0) {
      const move = outroMove(id, t, duration);
      if (move) return { move, at: t };
    }
  }
  return { move: null, at: null };
}

/** the shape a whole earlier play of `level` would have left */
function shapeOf(duration: number, level: (t: number) => number): Shape {
  const shape = emptyShape();
  for (let b = 0; b < BUCKETS; b++) shape[b] = levelFromRms(rms(level(((b + 0.5) / BUCKETS) * duration)));
  return shape;
}

describe("smart transitions", () => {
  it("starts the next song a few seconds into a fade-out", () => {
    // full until 205 s, then fades out over 12 s, then a little silence
    const level = (t: number) => (t < 205 ? -14 : t < 217 ? -14 - ((t - 205) / 12) * 50 : -120);
    const { move, at } = play(220, level);
    expect(move).toBe("fading");
    expect(at).toBeGreaterThan(207);
    expect(at).toBeLessThan(211);
  });

  it("leaves a quiet break alone and lets a song that stops dead end as before", () => {
    // drops all at once to a quiet bridge, comes back loud and stops dead
    const level = (t: number) => (t >= 200 && t < 207 ? -32 : -14);
    expect(play(220, level).move).toBeNull();
  });

  it("moves on two seconds into the silence at the end of a song", () => {
    const level = (t: number) => (t < 205 ? -14 : -120);
    const { move, at } = play(225, level);
    expect(move).toBe("silence");
    expect(at).toBeGreaterThanOrEqual(207);
    expect(at).toBeLessThan(207.6);
  });

  it("doesn't take a pause before a last chord for the end, on a song heard before", () => {
    const level = (t: number) => (t >= 210 && t < 213 ? -120 : t < 218 ? -14 : -120);
    // the first time, the pause looks like the end
    expect(play(222, level).at).toBeLessThan(213);
    // the next time, it carries on to the silence after the chord
    const again = play(222, level, { shape: shapeOf(222, level) });
    expect(again.move).toBe("silence");
    expect(again.at).toBeGreaterThanOrEqual(220);
  });

  it("doesn't fade over a loud finish a song heard before still has to come", () => {
    // fades down, then a big last chorus
    const level = (t: number) => (t < 200 ? -14 : t < 206 ? -14 - ((t - 200) / 6) * 20 : -12);
    expect(play(220, level).move).toBe("fading");
    expect(play(220, level, { shape: shapeOf(220, level) }).move).toBeNull();
  });

  it("knows a song's usual level from its shape when joined near the end", () => {
    // fades out right to the end of the file
    const level = (t: number) => (t < 205 ? -14 : -14 - ((t - 205) / 15) * 50);
    expect(play(220, level, { from: 198 }).move).not.toBe("fading");
    expect(play(220, level, { from: 198, shape: shapeOf(220, level) }).move).toBe("fading");
  });

  it("only watches the end of a song", () => {
    const readings = Array.from({ length: 80 }, (_, i) => ({ at: 100 + i / 20, db: -120 }));
    expect(decideOutro({ readings, position: 104, duration: 220, body: -14, shape: null })).toBeNull();
    expect(decideOutro({ readings: readings.map((r) => ({ ...r, at: r.at + 100 })), position: 204, duration: 220, body: -14, shape: null })).toBe("silence");
  });
});
