import { describe, expect, it } from "vitest";
import { finishRate, heardToEnd } from "./listeningStats";

describe("listening stats", () => {
  it("knows a play heard to the end, near enough", () => {
    expect(heardToEnd(170_000, 200_000)).toBe(true);
    expect(heardToEnd(150_000, 200_000)).toBe(false);
    expect(heardToEnd(30_000, 40_000)).toBe(true); // a short song: all but the last 20 s
    expect(heardToEnd(100_000, 0)).toBe(false);
  });

  it("works out a song's finish rate, or nothing for a song never played", () => {
    expect(finishRate([200_000, 190_000, 40_000, 31_000], 200_000)).toEqual({ plays: 4, finished: 2, rate: 0.5 });
    expect(finishRate([], 200_000)).toBeNull();
  });
});
