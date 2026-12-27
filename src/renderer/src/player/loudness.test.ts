import { describe, expect, it } from "vitest";
import { programmeDb } from "./liveMeter";
import { loudnessOf } from "./loudness";

const RATE = 48_000;
/** `seconds` of a tone at `db` below full scale, in both speakers */
function tone(db: number, seconds = 5, hz = 997): Float32Array[] {
  const x = new Float32Array(RATE * seconds);
  for (let i = 0; i < x.length; i++) x[i] = 10 ** (db / 20) * Math.sin((2 * Math.PI * hz * i) / RATE);
  return [x, x];
}

describe("loudnessOf", () => {
  it("measures the way broadcasters do", () => {
    // EBU Tech 3341: a 1 kHz tone at -23 dBFS in both speakers is -23 LUFS
    expect(loudnessOf([tone(-23)])).toBeCloseTo(-23, 1);
    expect(loudnessOf([tone(-33)])).toBeCloseTo(-33, 1);
  });

  it("leaves out the quiet parts", () => {
    // Tech 3341, case 3: ten seconds at -36, a minute at -23, ten at -36 is still -23
    expect(loudnessOf([tone(-36, 2), tone(-23, 12), tone(-36, 2)])).toBeCloseTo(-23, 1);
  });

  it("counts deep bass for little", () => {
    expect(loudnessOf([tone(-20, 5, 25)])!).toBeLessThan(loudnessOf([tone(-20)])! - 6);
  });

  it("has nothing to say about silence, or too little sound", () => {
    expect(loudnessOf([[new Float32Array(RATE * 3), new Float32Array(RATE * 3)]])).toBeNull();
    expect(loudnessOf([tone(-20, 0.5)])).toBeNull();
    expect(loudnessOf([])).toBeNull();
  });
});

describe("programmeDb", () => {
  it("hears a station's level through the pauses between songs", () => {
    const loud = new Array(40).fill(10 ** (-16.3 / 10)) as number[];
    const steady = programmeDb(loud)!;
    expect(steady).toBeCloseTo(-14, 0);
    expect(programmeDb([...loud, ...(new Array(30).fill(1e-9) as number[])])).toBeCloseTo(steady, 5);
    // someone talking softly between two songs
    expect(programmeDb([...loud, ...(new Array(10).fill(10 ** (-34 / 10)) as number[])])).toBeCloseTo(steady, 5);
  });

  it("waits until there's enough to go by", () => {
    expect(programmeDb([0.02, 0.02, 0.02])).toBeNull();
    expect(programmeDb(new Array(50).fill(0) as number[])).toBeNull();
  });
});
