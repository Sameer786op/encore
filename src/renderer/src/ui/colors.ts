// Accent colours: the presets, and the small amount of colour maths needed to
// keep any accent readable on a dark or a light window.

export interface AccentPreset {
  id: string;
  name: string;
  color: string;
  /** a two-colour swatch of its own instead of a flat one */
  logo?: [string, string];
  /** its own signature gradient, start to end; others run from the accent to its lighter partner */
  ramp?: [string, string, string];
}

export const ACCENTS: AccentPreset[] = [
  { id: "mercury", name: "Silver", color: "#eef1f7", logo: ["#ffffff", "#8f99ad"], ramp: ["#f5f7fb", "#aab4c8", "#66718a"] },
  { id: "ember", name: "Ember", color: "#ff5a1f", logo: ["#ffb35c", "#ff4d14"], ramp: ["#ff5a1f", "#ffc23d", "#93d920"] },
  { id: "encore", name: "Ruby", color: "#fa2d48" },
  { id: "sunset", name: "Sunset", color: "#ff7a1a" },
  { id: "amber", name: "Amber", color: "#ffb800" },
  { id: "forest", name: "Forest", color: "#34c759" },
  { id: "mint", name: "Mint", color: "#00c7be" },
  { id: "ocean", name: "Ocean", color: "#0a84ff" },
  { id: "indigo", name: "Indigo", color: "#5e5ce6" },
  { id: "violet", name: "Violet", color: "#af52de" },
  { id: "berry", name: "Berry", color: "#ff2d87" },
  { id: "aurora", name: "Aurora", color: "#40c8f4", logo: ["#2ee6c5", "#7a5cff"] },
  { id: "graphite", name: "Graphite", color: "#8e8e93", logo: ["#9a9aa1", "#3a3a40"] },
];

export const DEFAULT_ACCENT = ACCENTS[0];

type Rgb = [number, number, number];

export function parseHex(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
}

export function toHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`;
}

export function mix(a: Rgb, b: Rgb, amount: number): Rgb {
  return [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * amount) as Rgb;
}

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
/** the words and icons on polished metal */
const INK: Rgb = [10, 11, 14];

function luminance([r, g, b]: Rgb): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** nudge a colour toward black or white until it stands out from the background */
function readable(color: Rgb, background: Rgb, minimum: number): Rgb {
  const toward = luminance(background) > 0.5 ? BLACK : WHITE;
  let out = color;
  for (let step = 1; step <= 10 && contrast(out, background) < minimum; step++) out = mix(color, toward, step * 0.06);
  return out;
}

export interface AccentShades {
  /** buttons, highlights and links */
  accent: string;
  /** the accent as text: deepened on silver (or lifted on black) until it reads at 4.5:1 or better */
  ink: string;
  /** a lighter partner for gradients */
  light: string;
  /** a deeper one for the bottom of gradients */
  deep: string;
  /** "r g b", for shadows and glows with their own transparency */
  rgb: string;
  /** white or near-black, whichever reads better on the accent */
  onAccent: string;
  /** the signature gradient for meters, the seek bar and gradient text, start to end */
  ramp: [string, string, string];
  /** polished metal in this colour, five stops of light and shade; silver when the accent is */
  chrome: [string, string, string, string, string];
  /** what lights a dark plate from its corners (the highlights, their share picture): the gradient, or steel for
   *  silver, whose own near-white would wash the words out */
  glow: [string, string, string];
  /** switches, whose white knob has to show against them */
  steel: string;
}

const SILVER: [string, string, string, string, string] = ["#cfd5e0", "#ffffff", "#b4bccb", "#98a2b5", "#f4f6fa"];

// roughly what sits behind the accent in each theme
const DARK_SURFACE: Rgb = [24, 24, 28];
const LIGHT_SURFACE: Rgb = [246, 247, 250];

export function accentShades(color: string, theme: "dark" | "light", ramp?: [string, string, string]): AccentShades {
  const base = parseHex(color) ?? parseHex(DEFAULT_ACCENT.color)!;
  const surface = theme === "light" ? LIGHT_SURFACE : DARK_SURFACE;
  // the accent is also used for text and small icons, so it must stand out from the window
  const accent = readable(base, surface, 2.6);
  const onAccent = contrast(WHITE, accent) >= 3 ? "#ffffff" : "#16161a";
  const light = mix(accent, WHITE, 0.32);
  // the gradient's bright end (lime, amber) would vanish on silver, so each stop is deepened until it shows
  const silver = color.toLowerCase() === ACCENTS[0].color;
  const stops: Rgb[] = ramp ? ramp.map((c) => parseHex(c) ?? accent) : [accent, mix(accent, light, 0.5), light];
  // the light page is a little darker than its panes, so text aims above 4.5:1 against them
  const ink = readable(base, surface, theme === "light" ? 5.6 : 4.5);
  return {
    accent: toHex(accent),
    ink: toHex(ink),
    light: toHex(light),
    deep: toHex(mix(accent, BLACK, 0.35)),
    rgb: accent.map(Math.round).join(" "),
    onAccent,
    ramp: stops.map((c) => toHex(readable(c, surface, 2))) as [string, string, string],
    glow: silver ? ["#59627a", "#454d61", "#2f3648"] : (stops.map((c) => toHex(readable(c, surface, 2))) as [string, string, string]),
    chrome: silver ? SILVER : [toHex(mix(base, WHITE, 0.42)), toHex(mix(base, WHITE, 0.86)), toHex(readable(mix(base, WHITE, 0.2), INK, 4.5)), toHex(readable(mix(base, BLACK, 0.16), INK, 4.5)), toHex(mix(base, WHITE, 0.62))],
    steel: silver ? (theme === "light" ? "#3c4250" : "#76819b") : toHex(accent),
  };
}

export function presetFor(id: string): AccentPreset | undefined {
  return ACCENTS.find((a) => a.id === id);
}
