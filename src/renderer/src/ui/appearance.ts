import { useSettings, type GlassArea, type Settings } from "@/settings/store";
import { setLiquidLook, type Colour, type Heat } from "@/visuals/liquid/painter";
import { accentShades, DEFAULT_ACCENT, parseHex, presetFor, type AccentPreset, type AccentShades } from "./colors";

// Settings that change how the app looks live in CSS variables and one
// attribute on <html>, so every pane picks them up at once without
// re-rendering: the theme, the accent colour and how see-through the glass is.

type Theme = "dark" | "light";

const GLASS_OPACITY: Record<Exclude<Settings["glass"], "custom">, number> = { clear: 52, tinted: 76 };
const DEFAULT_BLUR = 22;

// with transparency effects turned off in Windows, the glass is nearly solid
const reduceTransparency = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-transparency: reduce)") : null;
const prefersDark = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;

export function effectiveTheme(theme: Settings["theme"]): Theme {
  if (theme === "system") return prefersDark?.matches === false ? "light" : "dark";
  return theme;
}

export function accentOf(settings: Pick<Settings, "accent" | "customAccent">): Pick<AccentPreset, "color" | "ramp" | "lava"> {
  if (settings.accent === "custom") return { color: settings.customAccent };
  return presetFor(settings.accent) ?? DEFAULT_ACCENT;
}

export function currentShades(theme: Theme = effectiveTheme(useSettings.getState().theme)): AccentShades {
  const { color, ramp, lava } = accentOf(useSettings.getState());
  return accentShades(color, theme, ramp, lava);
}

function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  if (theme === "light") root.dataset.theme = "light";
  else delete root.dataset.theme;
}

function applyAccent(shades: AccentShades): void {
  const style = document.documentElement.style;
  style.setProperty("--color-accent", shades.accent);
  style.setProperty("--color-accent-ink", shades.ink);
  style.setProperty("--color-accent-2", shades.light);
  style.setProperty("--color-accent-deep", shades.deep);
  style.setProperty("--color-on-accent", shades.onAccent);
  style.setProperty("--accent-rgb", shades.rgb);
  shades.ramp.forEach((c, i) => style.setProperty(`--ramp-${i + 1}`, c));
  shades.glow.forEach((c, i) => style.setProperty(`--glow-${i + 1}`, c));
  shades.lava.forEach((c, i) => style.setProperty(`--lava-${i + 1}`, c));
  style.setProperty("--steel", shades.steel);
  const { page, glass, control, tile, menu } = shades.stone;
  style.setProperty("--color-bg", `rgb(${page})`);
  style.setProperty("--backdrop-tint", page);
  style.setProperty("--glass-rgb", glass);
  style.setProperty("--glass-control-rgb", control);
  style.setProperty("--tile-rgb", tile);
  style.setProperty("--menu-rgb", menu);
}

/** the lava's colours as the GPU takes them */
const heatOf = (shades: AccentShades): Heat => shades.lava.map((c) => (parseHex(c) ?? [255, 102, 43]).map((v) => v / 255)) as Heat;

/** a picture behind the app: only then is there anything for the panes to be see-through to */
export const hasPicture = (settings: Pick<Settings, "background" | "wallpaper">) => settings.background === "artwork" || (settings.background === "wallpaper" && !!settings.wallpaper.url);

let noSea = false;
/** the lake is behind the app: the panes are glass over it */
export const hasSea = (settings: Pick<Settings, "sea">) => !noSea && settings.sea !== "off";
/** this computer can't draw the lake: the panes go back to solid */
export function seaFailed(): void {
  noSea = true;
  applyGlass(useSettings.getState());
}

function applyGlass(settings: Settings): void {
  const style = document.documentElement.style;
  // over the plain page the panes are solid, and nothing pays for blurring what isn't there
  document.documentElement.toggleAttribute("data-picture", hasPicture(settings) || hasSea(settings));
  document.documentElement.toggleAttribute("data-own-picture", hasPicture(settings));
  const area = (name: GlassArea) => {
    if (!hasPicture(settings) && !hasSea(settings)) return { alpha: 1, blur: 0 };
    // blurring something that moves is dear: on a slower computer the panes are nearly solid instead
    if (hasSea(settings) && settings.sea === "light") return { alpha: 0.93, blur: 0 };
    if (reduceTransparency?.matches) return { alpha: 0.9, blur: DEFAULT_BLUR };
    if (settings.glass === "custom") {
      const a = settings.glassAreas[name];
      return { alpha: Math.min(1, Math.max(0.05, a.opacity / 100)), blur: Math.max(0, a.blur) };
    }
    return { alpha: (GLASS_OPACITY[settings.glass] ?? GLASS_OPACITY.clear) / 100, blur: DEFAULT_BLUR };
  };
  const panels = area("panels");
  const sidebar = area("sidebar");
  const player = area("player");
  style.setProperty("--glass-alpha", String(panels.alpha));
  style.setProperty("--glass-blur", `${panels.blur}px`);
  style.setProperty("--sidebar-alpha", String(sidebar.alpha));
  style.setProperty("--sidebar-blur", `${sidebar.blur}px`);
  style.setProperty("--player-alpha", String(player.alpha));
  style.setProperty("--player-blur", `${player.blur}px`);
}

/**
 * Run a change that recolours the app, revealing the new look in a circle
 * that spreads from the click, the way Liner switches themes.
 */
export function revealChange(change: () => void, at?: { x: number; y: number }): void {
  const doc = document as Document & { startViewTransition?: (update: () => void) => { ready: Promise<void>; finished: Promise<void> } };
  if (!at || !doc.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    change();
    return;
  }
  const transition = doc.startViewTransition(change);
  // a window that isn't on screen can't animate; the change still happens without it
  transition.finished.catch(() => undefined);
  void transition.ready.then(() => {
    const radius = Math.hypot(Math.max(at.x, innerWidth - at.x), Math.max(at.y, innerHeight - at.y));
    document.documentElement.animate(
      { clipPath: [`circle(0px at ${at.x}px ${at.y}px)`, `circle(${radius}px at ${at.x}px ${at.y}px)`] },
      { duration: 650, easing: "cubic-bezier(0.32, 0.72, 0, 1)", pseudoElement: "::view-transition-new(root)" },
    );
  }, () => undefined);
}

/**
 * Keep the window's look in step with the settings. The mini player passes
 * `mini`: it always stays dark and only follows the accent.
 */
export function connectAppearance({ mini = false }: { mini?: boolean } = {}): () => void {
  const applyAll = () => {
    const settings = useSettings.getState();
    const theme = mini ? "dark" : effectiveTheme(settings.theme);
    applyTheme(theme);
    const shades = currentShades(theme);
    applyAccent(shades);
    setLiquidLook({ lava: heatOf(shades), page: shades.stone.page.split(" ").map((c) => Number(c) / 255) as Colour, light: theme === "light" });
    applyGlass(settings);
  };
  applyAll();
  if (!mini) {
    void window.encore.app.setTheme(useSettings.getState().theme);
    void window.encore.app.setIcon(useSettings.getState().appIcon);
  }

  const onSystemChange = () => applyAll();
  reduceTransparency?.addEventListener("change", onSystemChange);
  prefersDark?.addEventListener("change", onSystemChange);
  const stop = useSettings.subscribe((s, prev) => {
    const themeChanged = s.theme !== prev.theme;
    if (themeChanged || s.accent !== prev.accent || s.customAccent !== prev.customAccent || s.glass !== prev.glass || s.glassAreas !== prev.glassAreas || s.background !== prev.background || s.sea !== prev.sea || s.wallpaper !== prev.wallpaper) applyAll();
    if (mini) return;
    if (themeChanged) void window.encore.app.setTheme(s.theme);
    if (s.appIcon !== prev.appIcon) void window.encore.app.setIcon(s.appIcon);
  });
  return () => {
    stop();
    reduceTransparency?.removeEventListener("change", onSystemChange);
    prefersDark?.removeEventListener("change", onSystemChange);
  };
}
