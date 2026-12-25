import { useEffect, useMemo, useRef } from "react";
import { useReducedMotion } from "motion/react";
import { qrModules } from "@shared/qr";

// A QR code whose dark squares run together like drops: they swell out of the middle when it comes up and draw back
// into it when it's done with. It stays black on white with the standard's quiet border, so any camera reads it.

/** the quiet border, in modules */
const BORDER = 4;
const GROW_S = 0.75;

export function QrMetal({ text, size, gone, className }: { text: string | null; size: number; gone?: boolean; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const still = useReducedMotion();
  const grid = useMemo(() => (text ? qrModules(text) : null), [text]);
  const last = useRef(grid);
  if (grid) last.current = grid;

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    const modules = last.current;
    if (!el || !ctx || !modules) return;
    const n = modules.length;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    el.width = el.height = Math.round(size * dpr);
    const unit = el.width / (n + BORDER * 2);
    const middle = (n - 1) / 2;
    const dark = (x: number, y: number) => !!modules[y]?.[x];
    /** each drop's size at `t`, 0 to 1 in all: the ones in the middle go first */
    const paint = (t: number) => {
      ctx.clearRect(0, 0, el.width, el.height);
      ctx.fillStyle = "#0a0b0e";
      ctx.beginPath();
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          if (!dark(x, y)) continue;
          const wait = (Math.hypot(x - middle, y - middle) / (middle * 1.42)) * 0.55;
          const q = Math.max(0, Math.min(1, (t - wait) / 0.45));
          if (q <= 0) continue;
          const grown = 1 - (1 - q) ** 3;
          const px = (x + BORDER) * unit;
          const py = (y + BORDER) * unit;
          const side = unit * grown;
          ctx.roundRect(px + (unit - side) / 2, py + (unit - side) / 2, side, side, side * 0.42);
          // neighbours run together once both are there
          if (grown > 0.98) {
            if (dark(x + 1, y)) ctx.rect(px + unit / 2, py, unit, unit);
            if (dark(x, y + 1)) ctx.rect(px, py + unit / 2, unit, unit);
          }
        }
      }
      ctx.fill();
    };
    if (still) return paint(gone ? 0 : 1);
    let frame = 0;
    const from = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - from) / 1000 / GROW_S);
      paint(gone ? 1 - t : t);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [grid, size, gone, still]);

  return <canvas ref={canvas} role="img" aria-label="QR code for your phone" data-qr={text ?? undefined} className={className} style={{ width: size, height: size }} />;
}
