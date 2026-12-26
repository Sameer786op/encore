import { describe, expect, it } from "vitest";
import { giantName, invert } from "./world";

describe("giantName", () => {
  it("keeps the name and leaves out what's in brackets or after a dash", () => {
    expect(giantName("LUNA BALA (Slowed)")).toBe("LUNA BALA");
    expect(giantName("Blue Horizon Funk - Slowed")).toBe("BLUE HORIZON FUNK");
  });
  it("cuts a long name between words", () => expect(giantName("Studying Music for Better Concentration").length).toBeLessThanOrEqual(20));
  it("never comes out empty", () => expect(giantName("(Intro)")).toBe("(INTRO)"));
});

describe("invert", () => {
  it("undoes a matrix", () => {
    const m = [2, 0, 0, 0, 0, 3, 1, 0, 0, 0, 4, 0, 5, 6, 7, 1];
    const i = invert(m);
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) expect([0, 1, 2, 3].reduce((s, k) => s + m[k * 4 + r] * i[c * 4 + k], 0)).toBeCloseTo(r === c ? 1 : 0);
  });
});
