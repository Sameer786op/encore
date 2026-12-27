import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useLibrary } from "@/library/store";
import { useMoments } from "@/moments/store";
import { currentItem } from "@/player/queue";
import { usePlayer } from "@/player/store";
import { useWaveform } from "@/player/waveform";
import { barHeights } from "@/player/waveShape";
import { cn } from "@/lib/cn";
import { formatTime } from "@/lib/format";
import { LiquidCanvas } from "@/visuals/liquid/Liquid";
import { onLiquid } from "@/visuals/liquid/painter";
import { useScrub } from "./Slider";

// The seek bar: a line of water that lava runs along as the song plays, waving while there's music and lying flat when
// there isn't, with a drop at its head. Point at it and the song's loudness (player/waveform.ts measures it as it
// plays) rises out of the line, so you can see where the drop is before you go there. The song's marked moment glows
// round it, and grows with the song while it's being marked.
//
// Nothing here repaints while a song plays: the wave is painted once, and the GPU slides it along.

const LINE = 5;
const DROP = 20;
/** the wave: how far it swings, how long one is, and how thick the lava is; `TALL` has room for the light round it */
const SWING = 5;
const WAVE = 40;
const THICK = 5;
const TALL = 36;
/** room round the drop for its edge and its glow */
const ROOM = 18;
const BAR = 3;
const GAP = 2;

export function SeekTube({ className }: { className?: string }) {
  const position = usePlayer((s) => s.position);
  const duration = usePlayer((s) => s.duration);
  const seek = usePlayer((s) => s.seek);
  const playing = usePlayer((s) => s.status === "playing");
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const { percent, engaged, active, tip, tipPercent, props } = useScrub({ value: position, max: duration, label: "Seek", onCommit: seek, step: 5, formatValue: formatTime });
  const band = useMomentBand(position);
  const open = engaged && duration > 0;

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const played = (percent / 100) * width;
  const glide = !active && "transition-transform duration-200 ease-linear";
  const place = band && duration > 0 ? { left: `${(band.start / duration) * 100}%`, width: `${(Math.max(0.4, band.end - band.start) / duration) * 100}%` } : null;

  return (
    <div {...props} className={cn("group relative flex h-7 cursor-pointer touch-none items-center rounded-full outline-offset-2", className)}>
      <div ref={box} className="absolute inset-0">
        {/* what's still to come, which gives way to the loudness while you point at it */}
        <div className={cn("absolute inset-x-0 top-1/2 -translate-y-1/2 rounded-full bg-white/[0.13] shadow-[inset_0_1px_0.5px_var(--water-top),inset_0_0_0_0.5px_var(--water-rim)] transition-opacity duration-200", open && "opacity-0")} style={{ height: LINE, clipPath: `inset(0 0 0 ${played}px)` }} />
        {place && band && (
          <motion.div
            key={band.live ? "marking" : `${band.start}-${band.end}`}
            aria-hidden
            data-moment={band.live ? "marking" : "saved"}
            initial={band.live ? false : { opacity: 0, scaleY: 0.4 }}
            animate={{ opacity: 1, scaleY: open ? 2.6 : 1 }}
            transition={{ type: "spring", stiffness: 420, damping: 30 }}
            className={cn(
              "pointer-events-none absolute top-1/2 -mt-[7px] h-[14px] min-w-[14px] rounded-full bg-white/30 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.5)] moss:shadow-[inset_0_0_0_1px_rgb(12_13_17/0.35)]",
              band.live && "animate-pulse transition-[width] duration-200 ease-linear",
              open && "bg-white/[0.12] shadow-none moss:shadow-none",
            )}
            style={place}
          />
        )}
        {width > 0 && duration > 0 && (
          <>
            <div className={cn("pointer-events-none absolute inset-0 transition-opacity duration-200 [mask-image:linear-gradient(90deg,transparent,black_12px)]", open && "opacity-0")}>
              <div className={cn("absolute inset-0 overflow-hidden will-change-transform", glide)} style={{ transform: `translateX(${played - width}px)` }}>
                <div className={cn("absolute inset-0 will-change-transform", glide)} style={{ transform: `translateX(${width - played}px)` }}>
                  <span className={cn("absolute inset-x-0 top-1/2 -translate-y-1/2 rounded-full bg-[linear-gradient(180deg,var(--lava-3),var(--lava-4))] transition-opacity duration-300", playing && "opacity-0")} style={{ height: THICK - 1 }} />
                  <motion.div className="absolute inset-0" initial={false} animate={{ scaleY: playing ? 1 : 0.05, opacity: playing ? 1 : 0 }} transition={{ type: "spring", stiffness: 260, damping: 20, opacity: { duration: 0.25 } }}>
                    <Wave width={width} running={playing} />
                  </motion.div>
                </div>
              </div>
            </div>
            <AnimatePresence>{open && <Loudness key="loudness" width={width} played={played} tip={active ? played : (tipPercent / 100) * width} glide={!active} />}</AnimatePresence>
            <div className={cn("pointer-events-none absolute left-0 top-1/2 will-change-transform", glide)} style={{ transform: `translateX(${Math.max(DROP / 2, Math.min(width - DROP / 2, played))}px)` }}>
              <motion.div className="absolute" initial={false} animate={{ scaleX: active ? 0.82 : 1, scaleY: active ? 1.7 : open ? 1.3 : 1 }} transition={{ type: "spring", stiffness: 520, damping: 16 }}>
                <Head />
              </motion.div>
            </div>
          </>
        )}
      </div>
      {open && (
        <div className="glass-menu pointer-events-none absolute -top-8 -translate-x-1/2 whitespace-nowrap rounded-full px-2.5 py-1 font-display text-[12px] font-semibold tabular-nums text-ink" style={{ left: `${tipPercent}%` }}>
          {formatTime(tip)}
          {band && !band.live && tip >= band.start && tip <= band.end && <span className="text-ink-2"> moment</span>}
        </div>
      )}
    </div>
  );
}

/** a radio station's place in the bar: the wave runs its whole length, since there's no beginning to be past and no end to come */
export function LiveTube({ className }: { className?: string }) {
  const playing = usePlayer((s) => s.status === "playing");
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div aria-hidden className={cn("relative h-7", className)}>
      <div ref={box} className="absolute inset-0 overflow-hidden [mask-image:linear-gradient(90deg,transparent,black_14px,black_calc(100%-14px),transparent)]">
        <span className={cn("absolute inset-x-0 top-1/2 -translate-y-1/2 rounded-full bg-white/[0.13] transition-opacity duration-300", playing && "opacity-0")} style={{ height: LINE }} />
        {width > 0 && (
          <motion.div className="absolute inset-0" initial={false} animate={{ scaleY: playing ? 1 : 0.05, opacity: playing ? 1 : 0 }} transition={{ type: "spring", stiffness: 260, damping: 20, opacity: { duration: 0.25 } }}>
            <Wave width={width} running={playing} />
          </motion.div>
        )}
      </div>
    </div>
  );
}

/** the wave, one longer than the line, so it can slide by one and start again without anyone seeing */
function Wave({ width, running }: { width: number; running: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const paint = () => {
      const el = canvas.current;
      const ctx = el?.getContext("2d");
      if (!el || !ctx) return;
      const scale = window.devicePixelRatio || 1;
      el.width = Math.round((width + WAVE) * scale);
      el.height = Math.round(TALL * scale);
      ctx.scale(scale, scale);
      const css = getComputedStyle(document.documentElement);
      const heat = (n: number) => css.getPropertyValue(`--lava-${n}`).trim() || "#ff662b";
      const path = new Path2D();
      for (let x = -WAVE; x <= width + WAVE * 2; x += 2) path.lineTo(x, TALL / 2 + Math.sin((x / WAVE) * Math.PI * 2) * SWING);
      ctx.lineCap = ctx.lineJoin = "round";
      // hotter towards its foot, like every piece of it
      const lava = ctx.createLinearGradient(0, TALL / 2 - SWING - THICK / 2, 0, TALL / 2 + SWING + THICK / 2);
      for (const [at, n] of [[0, 2], [0.42, 3], [1, 4]]) lava.addColorStop(at, heat(n));
      for (const [style, thick, up, glow] of [[lava, THICK, 0, 8], [lava, THICK, 0, 0], ["rgb(255 255 255 / 0.7)", 1.1, -1.2, 0]] as const) {
        ctx.strokeStyle = style;
        ctx.lineWidth = thick;
        ctx.shadowColor = heat(3);
        ctx.shadowBlur = glow * scale;
        ctx.setTransform(scale, 0, 0, scale, 0, up * scale);
        ctx.stroke(path);
      }
    };
    paint();
    return onLiquid(paint);
  }, [width]);
  return <canvas ref={canvas} aria-hidden className="absolute left-0 top-1/2 max-w-none animate-wave" style={{ width: width + WAVE, height: TALL, marginTop: -TALL / 2, animationPlayState: running ? "running" : "paused" }} />;
}

/** the drop at the head of the lava */
function Head() {
  const side = DROP + ROOM * 2;
  const mid = side / 2;
  return (
    <>
      <span className="molten absolute rounded-full" style={{ left: -DROP / 2, top: -DROP / 2, width: DROP, height: DROP }} />
      <LiquidCanvas scene={{ width: side, height: side, shadow: 0, hot: 1, glow: 0.45, drops: [{ x: mid, y: mid, w: DROP / 2, h: DROP / 2, r: DROP / 2 }] }} left={-mid} top={-mid} />
    </>
  );
}

/** the song's loudness as a barcode: hot where you've been, dim where you haven't, a little brighter up to the pointer */
function Loudness({ width, played, tip, glide }: { width: number; played: number; tip: number; glide: boolean }) {
  const shape = useWaveform((s) => s.shape);
  const height = 34;
  const count = Math.max(8, Math.floor((width + GAP) / (BAR + GAP)));
  const path = useMemo(() => {
    const step = count > 1 ? (width - BAR) / (count - 1) : 0;
    return barHeights(shape, count)
      .map(({ height: k }, i) => {
        const h = Math.max(3, k * height);
        const x = i * step;
        const r = BAR / 2;
        return `M${x.toFixed(1)} ${((height - h) / 2 + r).toFixed(1)}a${r} ${r} 0 0 1 ${BAR} 0v${(h - BAR).toFixed(1)}a${r} ${r} 0 0 1 -${BAR} 0z`;
      })
      .join("");
  }, [shape, count, width]);
  const bars = (className: string) => (
    <svg width={width} height={height} aria-hidden className={cn("block", className)}>
      <path d={path} />
    </svg>
  );
  // a window over a lit copy: it slides right while its contents slide back as far, so only its edge moves
  const lit = (to: number, className: string, smooth: boolean) => (
    <div className={cn("absolute inset-0 overflow-hidden will-change-transform", smooth && "transition-transform duration-200 ease-linear")} style={{ transform: `translateX(${to - width}px)` }}>
      <div className={cn("absolute inset-0 will-change-transform", smooth && "transition-transform duration-200 ease-linear")} style={{ transform: `translateX(${width - to}px)` }}>
        {bars(className)}
      </div>
    </div>
  );
  return (
    <motion.div
      className="pointer-events-none absolute inset-x-0 top-1/2 -mt-[17px] h-[34px]"
      initial={{ opacity: 0, scaleY: 0.2 }}
      animate={{ opacity: 1, scaleY: 1 }}
      exit={{ opacity: 0, scaleY: 0.2, transition: { duration: 0.16 } }}
      transition={{ type: "spring", stiffness: 460, damping: 26, opacity: { duration: 0.12 } }}
    >
      {bars("fill-white/[0.2]")}
      {lit(Math.max(tip, played), "fill-white/[0.28]", false)}
      {lit(played, "fill-[var(--lava-3)]", glide)}
    </motion.div>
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
