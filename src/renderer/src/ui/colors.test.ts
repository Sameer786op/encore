import { describe, expect, it } from "vitest";
import { ACCENTS, accentShades, contrast, parseHex } from "./colors";

// what accent-coloured text sits on: a dark tile, and the light theme's panes and its slightly darker page
const DARK_TILE = parseHex("#121214")!;
const LIGHT_PANE = parseHex("#f6f7fa")!;
const LIGHT_PAGE = parseHex("#e4e6eb")!;

describe("accent colours", () => {
  it("keeps accent text at 4.5:1 or better in both modes, for every preset and odd custom colours", () => {
    const colors = [...ACCENTS.map((a) => a.color), "#ffff00", "#0000ff", "#7fff00", "#222222"];
    for (const color of colors) {
      const dark = parseHex(accentShades(color, "dark").ink)!;
      const light = parseHex(accentShades(color, "light").ink)!;
      expect(contrast(dark, DARK_TILE), `${color} on a dark tile`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(light, LIGHT_PANE), `${color} on a light pane`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(light, LIGHT_PAGE), `${color} on the light page`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("leaves the ember accent as it is where it already reads", () => {
    const shades = accentShades("#ff5a1f", "dark");
    expect(shades.ink).toBe(shades.accent);
  });

  it("polishes silver as silver, and tints the metal for any other accent", () => {
    expect(accentShades(ACCENTS[0].color, "dark").chrome[1]).toBe("#ffffff");
    const blue = parseHex(accentShades("#0a84ff", "dark").chrome[2])!;
    expect(blue[2]).toBeGreaterThan(blue[0]);
  });

  it("keeps black words readable all over the metal", () => {
    for (const { color, ramp } of ACCENTS) for (const stop of accentShades(color, "dark", ramp).chrome) expect(contrast(parseHex("#0a0b0e")!, parseHex(stop)!), `${color} ${stop}`).toBeGreaterThanOrEqual(4.5);
  });
});
