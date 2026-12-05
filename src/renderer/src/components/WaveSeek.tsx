import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { useLibrary } from "@/library/store";
import { useMoments } from "@/moments/store";
import { currentItem } from "@/player/queue";
import { usePlayer } from "@/player/store";
import { useWaveform } from "@/player/waveform";
import { barHeights, type Bar } from "@/player/waveShape";
import { cn } from "@/lib/cn";
import { formatTime } from "@/lib/format";
import { useScrub } from "./Slider";

// The seek bar as a barcode of the song's loudness (player/waveform.ts
// measures it as the song plays). What you've heard is lit along the
// signature gradient; the rest waits, dim. Hover shows where you'd land.
//
// Nothing here repaints while a song plays: the lit copy is uncovered by two
// equal and opposite slides that the GPU runs, and the bars glide only when
// many change at once (a new song, a resize), not each time one is measured.
//
// The song's marked moment glows behind the bars, and grows with the song while it's being marked.

const BAR = 3;
const GAP = 2;
/** more bars than this changing at once is a new shape, worth gliding to */
const MORPH_BARS = 3;
const MORPH_MS = 800;

export function WaveSeek({ className, bar = BAR, gap = GAP }: { className?: string; bar?: number; gap?: number }) {
  const position = usePlayer((s) => s.position);
  const duration = usePlayer((s) => s.duration);
  const seek = usePlayer((s) => s.seek);
  const shape = useWaveform((s) => s.shape);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const { percent, engaged, active, tip, tipPercent, props } = useScrub({ value: position, max: duration, label: "Seek", onCommit: seek, step: 5, formatValue: formatTime });
  const band = useMomentBand(position);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const count = Math.max(8, Math.floor((size.w + gap) / (bar + gap)));
  const bars = useMemo(() => barHeights(shape, count), [shape, count]);
  const morphing = useMorphing(bars);
  // spread the bars so the last one ends at the edge
  const step = count > 1 ? (size.w - bar) / (count - 1) : 0;
  const played = (percent / 100) * size.w;
  const shapes = useMemo(
    () =>
      bars.map((b, i) => {
        const h = Math.max(3, b.height * size.h);
        return <rect key={i} x={i * step} y={(size.h - h) / 2} width={bar} height={h} rx={bar / 2} className={morphing ? "transition-[height,y] duration-700 ease-[cubic-bezier(0.32,0.72,0,1)]" : undefined} />;
      }),
    [bars, size.h, step, bar, morphing],
  );
  const lit = useMemo(
    () => (
      <svg width={size.w} height={size.h} className="block overflow-visible" aria-hidden>
        <defs>
          <linearGradient id={`${id}g`} gradientUnits="userSpaceOnUse" x1="0" x2={size.w} y1="0" y2="0">
            <stop offset="0" stopColor="var(--ramp-1)" />
            <stop offset="0.5" stopColor="var(--ramp-2)" />
            <stop offset="1" stopColor="var(--ramp-3)" />
          </linearGradient>
          <clipPath id={`${id}l`}>{shapes}</clipPath>
        </defs>
        <rect width={size.w} height={size.h} fill={`url(#${id}g)`} clipPath={`url(#${id}l)`} />
      </svg>
    ),
    [id, size.w, size.h, shapes],
  );
  const glide = !active && "transition-transform duration-200 ease-linear";

  return (
    <div {...props} className={cn("group relative flex cursor-pointer touch-none items-center outline-offset-4", className)}>
      {band && duration > 0 && (
        <motion.div
          key={band.live ? "marking" : `${band.start}-${band.end}`}
          aria-hidden
          data-moment={band.live ? "marking" : "saved"}
          initial={band.live ? false : { opacity: 0, scaleY: 0.4 }}
          animate={{ opacity: 1, scaleY: 1 }}
          transition={{ type: "spring", stiffness: 420, damping: 30 }}
          className={cn(
            // marked like a selection: a soft fill, and the accent along its top and bottom edges
            "pointer-events-none absolute -inset-y-1 min-w-3 rounded-[7px] bg-[rgb(var(--accent-rgb)/0.16)]",
            band.live ? "shadow-[0_0_20px_-4px_rgb(var(--accent-rgb)/0.75)] transition-[width] duration-200 ease-linear" : "shadow-[0_0_14px_-6px_rgb(var(--accent-rgb)/0.6)]",
          )}
          style={{ left: `${(band.start / duration) * 100}%`, width: `${(Math.max(0.4, band.end - band.start) / duration) * 100}%` }}
        >
          <span className={cn("absolute inset-x-0 top-0 h-[2px] rounded-full bg-accent", band.live && "animate-pulse")} />
          <span className={cn("absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-accent", band.live && "animate-pulse")} />
        </motion.div>
      )}
      <div ref={box} className="absolute inset-0">
        {size.w > 0 && (
          <>
            <svg width={size.w} height={size.h} className="block overflow-visible" aria-hidden>
              <defs>
                <clipPath id={`${id}c`}>{shapes}</clipPath>
              </defs>
              <g clipPath={`url(#${id}c)`}>
                <rect width={size.w} height={size.h} className={cn("transition-[fill] duration-300", engaged ? "fill-white/[0.26]" : "fill-white/[0.17]")} />
                {/* where you'd land, while hovering */}
                {engaged && !active && tipPercent > percent && <rect x={played} width={(tipPercent / 100) * size.w - played} height={size.h} className="fill-white/[0.18]" />}
              </g>
            </svg>
            {/* what you've heard: the window slides right as the song plays and its contents slide back left as far,
                so the lit copy stays put and only its right edge moves. The window reaches out over the
                buttons to the left of the bar, so it must never take the mouse. */}
            <div className={cn("pointer-events-none absolute inset-0 overflow-hidden will-change-transform", glide)} style={{ transform: `translateX(${played - size.w}px)` }}>
              <div className={cn("pointer-events-none absolute inset-0 will-change-transform", glide)} style={{ transform: `translateX(${size.w - played}px)` }}>
                {lit}
              </div>
            </div>
          </>
        )}
      </div>
      {engaged && duration > 0 && (
        <div className="glass-menu pointer-events-none absolute -top-8 -translate-x-1/2 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums text-ink" style={{ left: `${tipPercent}%` }}>
          {formatTime(tip)}
          {band && !band.live && tip >= band.start && tip <= band.end && <span className="text-accent-ink"> · moment</span>}
        </div>
      )}
    </div>
  );
}

/** the part of the song to light: the one being marked, the Moments mix's part, or the song's moment */
function useMomentBand(position: number): { start: number; end: number; live: boolean } | null {
  const trackId = usePlayer((s) => currentItem(s.queue)?.track.id ?? null);
  const clip = usePlayer((s) => currentItem(s.queue)?.clip ?? null);
  const moment = useLibrary((s) => (trackId ? s.momentsById.get(trackId) : undefined));
  const marking = useMoments((s) => (s.marking && s.marking.track.id === trackId ? s.marking : null));
  if (marking) return { start: Math.min(marking.start, position), end: Math.max(marking.start, position), live: true };
  const part = clip ?? moment;
  return part ? { start: part.start, end: part.end, live: false } : null;
}

/** true for a moment after many bars change at once, so they glide to their new heights; one bar filled in as the song plays just appears */
function useMorphing(bars: Bar[]): boolean {
  const [seen, setSeen] = useState({ bars, until: 0 });
  if (seen.bars !== bars) {
    const changed = bars.length !== seen.bars.length ? bars.length : bars.reduce((n, b, i) => n + (b.height !== seen.bars[i].height ? 1 : 0), 0);
    setSeen({ bars, until: changed > MORPH_BARS ? performance.now() + MORPH_MS : seen.until });
  }
  return performance.now() < seen.until;
}
