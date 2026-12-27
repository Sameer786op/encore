import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motion } from "motion/react";
import { LoaderCircle, Minus, Plus, Search, Timer } from "lucide-react";
import { isLive, type LyricLine, type Lyrics, type Track } from "@shared/types";
import { Label } from "@/components/home/Tile";
import { usePlayer } from "@/player/store";
import { useSettings } from "@/settings/store";
import { findSong, useAsHeard } from "@/stations/store";
import { cn } from "@/lib/cn";
import { TapTiming } from "./TapTiming";
import { clearMyTiming, useLyrics, useLyricsOffset } from "./useLyrics";

// The lyrics in the full-screen player. The line being sung grows and fills
// in as it's sung, with the signature gradient at the head of the fill; the
// lines around it wait, dimmed.

const INTERLUDE = "♪";
/** pauses longer than this get the three animated dots */
const LONG_PAUSE_S = 6;
/** after the user scrolls, leave the view alone for this long */
const HANDS_OFF_MS = 3500;

/** the font size of the other lines, and of the line being sung */
const SIZES = { small: [21, 28], medium: [25, 36], large: [30, 44] } as const;

/** sung words in ink, the gradient where the singing is, the rest of the line dimmed */
export const FILL =
  "linear-gradient(90deg, var(--color-ink) calc(var(--p, 0%) - 16%), var(--ramp-1) calc(var(--p, 0%) - 8%), var(--ramp-3) var(--p, 0%), color-mix(in srgb, var(--color-ink) 42%, transparent) calc(var(--p, 0%) + 2%))";

/** the index of the line that is being sung at `time` */
export function activeLine(lines: LyricLine[], time: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= time) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** the playback position, smoothed between the player's quarter-second updates */
export function useSmoothPosition(onFrame: (seconds: number) => void): void {
  const sample = useRef({ position: usePlayer.getState().position, at: performance.now() });
  useEffect(
    () =>
      usePlayer.subscribe((s, before) => {
        if (s.position !== before.position) sample.current = { position: s.position, at: performance.now() };
      }),
    [],
  );
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const playing = usePlayer.getState().status === "playing";
      const { position, at } = sample.current;
      onFrame(playing ? position + Math.min(0.5, (performance.now() - at) / 1000) : position);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [onFrame]);
}

/** three dots that light up one by one through a pause; --pn is the line's progress, 0..1 */
export function Dots() {
  return (
    <span className="inline-flex items-center gap-2 py-2">
      {[0, 1, 2].map((i) => (
        <motion.span
          key={i}
          className="size-2.5 rounded-full bg-ink"
          style={{ opacity: `clamp(0.25, calc(var(--pn, 0) * 3 - ${i}), 1)` }}
          animate={{ scale: [1, 1.15, 1] }}
          transition={{ repeat: Infinity, duration: 1.6, delay: i * 0.2 }}
        />
      ))}
    </span>
  );
}

function Synced({ lines, offset }: { lines: LyricLine[]; offset: number }) {
  const seek = usePlayer((s) => s.seek);
  const size = useSettings((s) => s.lyricsSize);
  const container = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [active, setActive] = useState(-1);
  const touchedAt = useRef(0);

  // the gap before each line, to know which pauses deserve dots
  const pauses = useMemo(() => lines.map((line, i) => (lines[i + 1]?.time ?? line.time + 4) - line.time), [lines]);

  useSmoothPosition(
    useMemo(
      () => (seconds: number) => {
        const time = seconds - offset;
        const index = activeLine(lines, time);
        setActive((prev) => (prev === index ? prev : index));
        // progress through the line goes straight to CSS, so frames don't re-render the list
        // progress goes on the sung line alone: set on the whole list, every line's style is worked out again
        // each frame, and the garbage that leaves piled up to a few hundred MB with the full-screen player open
        const line = index >= 0 ? lineRefs.current[index] : null;
        if (line) {
          const length = Math.max(0.3, (lines[index + 1]?.time ?? lines[index].time + 4) - lines[index].time);
          const progress = Math.min(1, Math.max(0, (time - lines[index].time) / length));
          line.style.setProperty("--p", `${(progress * 100).toFixed(1)}%`);
          line.style.setProperty("--pn", progress.toFixed(3));
        }
      },
      [lines, offset],
    ),
  );

  // keep the sung line about a third of the way down
  useLayoutEffect(() => {
    const box = container.current;
    const place = (behavior: ScrollBehavior) => {
      const el = lineRefs.current[Math.max(0, active)];
      if (!box || !el || Date.now() - touchedAt.current < HANDS_OFF_MS) return;
      box.scrollTo({ top: el.offsetTop - box.clientHeight * 0.3, behavior });
    };
    place(active < 0 ? "auto" : "smooth");
    // the sung line grows as it becomes the one, so settle again once it has
    const settle = setTimeout(() => place("smooth"), 560);
    return () => clearTimeout(settle);
  }, [active]);

  const [small, big] = SIZES[size];
  return (
    <div
      ref={container}
      onWheel={() => (touchedAt.current = Date.now())}
      onPointerDown={() => (touchedAt.current = Date.now())}
      className="scrollbar-none relative h-full overflow-y-auto [mask-image:linear-gradient(to_bottom,transparent,black_10%,black_80%,transparent)]"
    >
      <div className="h-[30%]" />
      {lines.map((line, i) => {
        const isActive = i === active;
        const distance = Math.abs(i - active);
        const isPause = line.text === INTERLUDE;
        if (isPause && pauses[i] < LONG_PAUSE_S && !isActive)
          return (
            <div
              key={i}
              ref={() => {
                lineRefs.current[i] = null;
              }}
              className="h-3"
            />
          );
        return (
          <button
            key={`${i}-${line.time}`}
            ref={(el) => {
              lineRefs.current[i] = el;
            }}
            onClick={() => seek(line.time + offset + 0.01)}
            className={cn(
              "block w-full py-[7px] text-left font-display font-semibold leading-[1.17] tracking-[-0.03em] text-ink transition-[font-size,opacity,filter] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)]",
              isActive ? "opacity-100" : i < active ? "opacity-[0.32] hover:opacity-70" : "opacity-[0.42] hover:opacity-75",
            )}
            style={{ fontSize: isActive ? big : small, filter: isActive || Date.now() - touchedAt.current < HANDS_OFF_MS ? "none" : `blur(${Math.min(2, distance * 0.4)}px)` }}
          >
            {isPause ? (
              isActive ? (
                <Dots />
              ) : (
                <span className="opacity-70">• • •</span>
              )
            ) : isActive ? (
              <span className="bg-clip-text text-transparent" style={{ backgroundImage: FILL }}>
                {line.text}
              </span>
            ) : (
              line.text
            )}
          </button>
        );
      })}
      <div className="h-[60%]" />
    </div>
  );
}

/** nudge the timing for this song, when the lyrics run early or late */
export function Offset({ offset, setOffset }: { offset: number; setOffset: (value: number) => void }) {
  return (
    <div className="flex items-center gap-0.5 rounded-full bg-[var(--row-on)] p-0.5 text-[11.5px] font-semibold text-ink-2 shadow-[inset_0_0_0_1px_var(--ring)]">
      <button onClick={() => setOffset(offset - 0.5)} aria-label="Show lyrics earlier" title="Earlier" className="grid size-6 place-items-center rounded-full hover:bg-white/10 hover:text-ink">
        <Minus className="size-3" />
      </button>
      <button onClick={() => setOffset(0)} title="Reset timing" className="min-w-[54px] rounded-full px-1 tabular-nums hover:text-ink">
        {offset === 0 ? "In sync" : `${offset > 0 ? "+" : ""}${offset.toFixed(1)}s`}
      </button>
      <button onClick={() => setOffset(offset + 0.5)} aria-label="Show lyrics later" title="Later" className="grid size-6 place-items-center rounded-full hover:bg-white/10 hover:text-ink">
        <Plus className="size-3" />
      </button>
    </div>
  );
}

const SOURCES: Record<string, string> = { lrclib: "LRCLIB", youtube: "YouTube Music" };

/** how the lines got their times, for beside "Lyrics" */
function timingNote(lyrics: Lyrics | null): string {
  if (!lyrics) return "";
  if (lyrics.instrumental) return ", instrumental";
  if (lyrics.synced) return { exact: ", in time with the song", stretched: ", timed from the original", mine: ", your timing" }[lyrics.timing ?? "exact"];
  return ", words only";
}

/** words that came without times, drifting down with the song so the part being sung is about in view */
function ScrollingWords({ text }: { text: string }) {
  const box = useRef<HTMLDivElement>(null);
  const touchedAt = useRef(0);
  const movedAt = useRef(0);
  useSmoothPosition(
    useMemo(
      () => (seconds: number) => {
        const el = box.current;
        const duration = usePlayer.getState().duration;
        const now = performance.now();
        // about once a second, and never while you're reading on your own
        if (!el || !(duration > 0) || now - movedAt.current < 1000 || Date.now() - touchedAt.current < HANDS_OFF_MS) return;
        movedAt.current = now;
        // most songs open and close without singing
        const progress = Math.min(1, Math.max(0, (seconds / duration - 0.08) / 0.84));
        const top = progress * (el.scrollHeight - el.clientHeight);
        if (Math.abs(el.scrollTop - top) > 4) el.scrollTo({ top, behavior: "smooth" });
      },
      [],
    ),
  );
  return (
    <div
      ref={box}
      onWheel={() => (touchedAt.current = Date.now())}
      onPointerDown={() => (touchedAt.current = Date.now())}
      className="scrollbar-none h-full overflow-y-auto pb-[40%] pt-[20%] [mask-image:linear-gradient(to_bottom,transparent,black_12%,black_80%,transparent)]"
    >
      <p className="whitespace-pre-line font-display text-[24px] font-semibold leading-snug tracking-[-0.02em] text-ink/85">{text}</p>
    </div>
  );
}

/** the lines to tap in Fix timing: the words, without the pause marks */
const wordLines = (lyrics: Lyrics) =>
  lyrics.synced ? lyrics.synced.map((l) => l.text).filter((t) => t !== INTERLUDE) : (lyrics.plain ?? "").split(/\r?\n/).map((t) => t.trim()).filter(Boolean);

function Instrumental() {
  return (
    <div className="grid h-full place-items-center px-4 text-center">
      <div>
        <div className="flex justify-center" style={{ ["--pn" as string]: 1 }}>
          <Dots />
        </div>
        <p className="mt-3 font-display text-[22px] font-semibold tracking-[-0.02em] text-ink/80">Instrumental</p>
        <p className="mt-2 text-[13px] font-semibold text-ink-3">Nothing to sing along to. Enjoy the music.</p>
      </div>
    </div>
  );
}

/** the lyrics tile's insides: what they are, the words, then `footer` beside where they're from */
export function LyricsView({ track, footer }: { track: Track | null; footer?: ReactNode }) {
  const state = useLyrics(track);
  const shown = useAsHeard(track);
  const [offset, setOffset] = useLyricsOffset(track?.id);
  const lyrics = state.status === "ready" ? state.lyrics : null;
  const [tapping, setTapping] = useState<string | null>(null);
  // a new song leaves Fix timing
  useEffect(() => setTapping(null), [track?.id]);
  const canFix = !!track && !!lyrics && !lyrics.instrumental && wordLines(lyrics).length > 0;

  let body: ReactNode;
  if (state.status === "loading") {
    body = (
      <div className="grid h-full place-items-center text-ink-3">
        <LoaderCircle className="size-6 animate-spin" />
      </div>
    );
  } else if (!lyrics) {
    body = (
      <div className="grid h-full place-items-center px-4 text-center">
        <div>
          <p className="font-display text-[22px] font-semibold tracking-[-0.02em] text-ink/80">{isLive(track) ? "Live radio has no lyrics" : "No lyrics for this one"}</p>
          <p className="mt-2 text-[13px] font-semibold text-ink-3">{isLive(track) ? "Find the song to play it whole, with its words." : state.status === "error" ? "The lyrics service couldn't be reached." : "Enjoy the music."}</p>
          {isLive(track) && shown && shown !== track && (
            <button onClick={() => findSong(shown.title)} className="glass-control pressable mt-5 inline-flex h-10 items-center gap-2 rounded-full px-5 text-[13.5px] font-semibold text-ink hover:brightness-125">
              <Search className="size-4" strokeWidth={2.4} /> Find this song
            </button>
          )}
        </div>
      </div>
    );
  } else if (tapping === track?.id && track) {
    body = (
      <TapTiming
        track={track}
        texts={wordLines(lyrics)}
        onDone={(saved) => {
          setTapping(null);
          // tapped times are exact: no nudge on top of them
          if (saved) setOffset(0);
        }}
      />
    );
  } else if (lyrics.instrumental) {
    body = <Instrumental />;
  } else if (lyrics.synced) {
    body = <Synced lines={lyrics.synced} offset={offset} />;
  } else {
    body = <ScrollingWords text={lyrics.plain ?? ""} />;
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-7 shrink-0 items-center justify-between gap-3">
        <Label>Lyrics{timingNote(lyrics)}</Label>
        <div className="flex items-center gap-1.5">
          {lyrics?.synced && !lyrics.instrumental && !tapping && <Offset offset={offset} setOffset={setOffset} />}
          {canFix && !tapping && (
            <button
              onClick={() => setTapping(track!.id)}
              title="Tap along as each line starts, and keep those times for this song"
              className="pressable inline-flex h-7 items-center gap-1 rounded-full bg-[var(--row-on)] px-2.5 text-[11.5px] font-semibold text-ink-2 shadow-[inset_0_0_0_1px_var(--ring)] hover:text-ink"
            >
              <Timer className="size-3.5" /> Fix timing
            </button>
          )}
          {lyrics?.timing === "mine" && !tapping && (
            <button onClick={() => track && void clearMyTiming(track)} title="Go back to the timing that was found" className="pressable h-7 rounded-full px-2 text-[11.5px] font-semibold text-ink-3 hover:text-ink">
              Undo mine
            </button>
          )}
        </div>
      </div>
      <div className="relative mt-2 min-h-0 flex-1">{body}</div>
      {/* in a narrow tile, where they're from goes under the footer */}
      <div className="mt-3 flex min-h-[34px] shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        {footer}
        {lyrics && !lyrics.instrumental && (
          <p
            className="whitespace-nowrap text-[11px] font-semibold text-ink-3"
            title={lyrics.timing === "stretched" && lyrics.original ? `Timed from "${lyrics.original.title}"${lyrics.original.artist ? ` by ${lyrics.original.artist}` : ""}, stretched to this edit's length` : undefined}
          >
            Lyrics from {SOURCES[lyrics.source] ?? "the file"}
            {lyrics.provider ? ` · ${lyrics.provider}` : ""}
          </p>
        )}
      </div>
    </div>
  );
}
