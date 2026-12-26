import { describe, expect, it } from "vitest";
import { ACCENTS, accentShades, contrast, DEFAULT_ACCENT, LAVA_INK, parseHex } from "./colors";

// what accent-coloured text sits on: a dark tile, and the light theme's panes and its slightly darker page
const DARK_TILE = parseHex("#1f0e0e")!;
const LIGHT_PANE = parseHex("#fdf8f6")!;
const LIGHT_PAGE = parseHex("#f3ebe8")!;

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

  it("has lava of its own for the default, and works it out for any other colour, hotter always lighter", () => {
    expect(accentShades(DEFAULT_ACCENT.color, "dark", DEFAULT_ACCENT.ramp, DEFAULT_ACCENT.lava).lava).toEqual(DEFAULT_ACCENT.lava);
    const blue = accentShades("#0a84ff", "dark").lava.map((c) => parseHex(c)!);
    expect(blue[2][2]).toBeGreaterThan(blue[2][0]);
    for (const color of [...ACCENTS.map((a) => a.color), "#222222", "#0000ff", "#ffffff"]) {
      const steps = accentShades(color, "dark").lava.map((c) => contrast(parseHex(c)!, [0, 0, 0]));
      expect([...steps].sort((a, b) => a - b), color).toEqual(steps);
    }
  });

  it("keeps dark words readable on hot lava", () => {
    for (const { color, ramp, lava } of ACCENTS) for (const stop of accentShades(color, "dark", ramp, lava).lava.slice(2)) expect(contrast(LAVA_INK, parseHex(stop)!), `${color} ${stop}`).toBeGreaterThanOrEqual(4.5);
  });
});

describe("the stone round the lava", () => {
  it("takes a little of the lava's colour, and stays dark by night and pale by day", () => {
    const sum = (rgb: string) => rgb.split(" ").reduce((s, c) => s + Number(c), 0);
    for (const { color, ramp, lava } of ACCENTS) {
      const dark = accentShades(color, "dark", ramp, lava).stone;
      const light = accentShades(color, "light", ramp, lava).stone;
      expect(sum(dark.page), color).toBeLessThan(40);
      expect(sum(light.page), color).toBeGreaterThan(690);
      // each layer stands out from the one under it
      expect(sum(dark.glass)).toBeGreaterThan(sum(dark.page));
      expect(sum(dark.menu)).toBeGreaterThan(sum(dark.tile));
      expect(sum(light.tile)).toBeGreaterThan(sum(light.page));
    }
  });
});
