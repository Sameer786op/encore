import { describe, expect, it } from "vitest";
import { momentBetween } from "./range";

describe("song moments", () => {
  it("is the part between the two presses", () => {
    expect(momentBetween(62.04, 91.96, 240)).toEqual({ start: 62, end: 92 });
  });

  it("works whichever press came first (after seeking back while marking)", () => {
    expect(momentBetween(90, 60, 240)).toEqual({ start: 60, end: 90 });
  });

  it("is at least 5 seconds long", () => {
    expect(momentBetween(30, 31.5, 240)).toEqual({ start: 30, end: 35 });
  });

  it("is at most a minute long", () => {
    expect(momentBetween(10, 100, 240)).toEqual({ start: 10, end: 70 });
  });

  it("stays inside the song near its end", () => {
    expect(momentBetween(238, 239, 240)).toEqual({ start: 235, end: 240 });
  });
});
