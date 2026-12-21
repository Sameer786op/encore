import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { Check, LoaderCircle, RotateCcw, Undo2, X } from "lucide-react";
import type { LyricLine, Track } from "@shared/types";
import { getPlaybackTime, usePlayer } from "@/player/store";
import { cn } from "@/lib/cn";
import { friendlyError } from "@/lib/errors";
import { toast } from "@/ui/toast";
import { saveMyTiming } from "./useLyrics";

// Fix timing: the song plays and you press Space (or the big button) as each line starts. Once every
// line has its moment they're kept for this song and win over any timing found. Backspace takes the last
// one back; Esc leaves without changing anything.

const INTERLUDE = "♪";
/** a wait this long between two lines gets the pause dots */
const LONG_WAIT_S = 8;

const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;

/** the tapped lines, with pause dots in the long waits */
export function tappedLines(texts: string[], taps: number[]): LyricLine[] {
  const lines: LyricLine[] = [];
  taps.forEach((time, i) => {
    lines.push({ time: Math.round(time * 1000) / 1000, text: texts[i] });
    const next = taps[i + 1];
    if (next !== undefined && next - time >= LONG_WAIT_S) lines.push({ time: Math.round((time + Math.min(4, (next - time) / 2)) * 1000) / 1000, text: INTERLUDE });
  });
  return lines;
}

export function TapTiming({ track, texts, onDone }: { track: Track; texts: string[]; onDone: (saved: boolean) => void }) {
  const [taps, setTaps] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<(HTMLDivElement | null)[]>([]);
  const next = taps.length;

  const tap = useCallback(() => {
    // each moment after the one before: a tap during a seek back doesn't scramble the order
    setTaps((t) => (t.length >= texts.length ? t : [...t, Math.max(getPlaybackTime(), (t[t.length - 1] ?? -1) + 0.05)]));
  }, [texts.length]);
  const undo = useCallback(() => setTaps((t) => t.slice(0, -1)), []);

  const save = useCallback(
    async (count: number) => {
      if (count === 0) return onDone(false);
      setSaving(true);
      try {
        await saveMyTiming(track, tappedLines(texts.slice(0, count), taps.slice(0, count)).concat(
          // lines not reached keep coming, a beat apart, after the last one tapped
          texts.slice(count).map((text, i) => ({ time: Math.round((taps[count - 1] + 2 * (i + 1)) * 1000) / 1000, text })),
        ));
        onDone(true);
      } catch (err) {
        setSaving(false);
        toast(friendlyError(err, "Couldn't keep the timing"), { kind: "error" });
      }
    },
    [track, texts, taps, onDone],
  );

  // every line has its moment: keep them
  useEffect(() => {
    if (taps.length === texts.length && texts.length > 0 && !saving) void save(texts.length);
  }, [taps.length, texts.length, saving, save]);

  // Space and Enter tap, Backspace undoes, Esc leaves: before the app's own shortcuts hear them
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.key === " " || e.key === "Enter") tap();
      else if (e.key === "Backspace") undo();
      else if (e.key === "Escape") onDone(false);
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [tap, undo, onDone]);

  // keep the line to tap a third of the way down
  useLayoutEffect(() => {
    const box = list.current;
    const el = lineRefs.current[Math.min(next, texts.length - 1)];
    if (box && el) box.scrollTo({ top: el.offsetTop - box.clientHeight * 0.3, behavior: "smooth" });
  }, [next, texts.length]);

  const restart = () => {
    setTaps([]);
    const player = usePlayer.getState();
    player.seek(0);
    if (player.status !== "playing") player.togglePlay();
  };

  return (
    <div className="flex h-full min-h-0 flex-col" data-tap-timing="">
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <button onClick={restart} className="pressable inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--row-on)] px-3 text-[12.5px] font-semibold text-ink shadow-[inset_0_0_0_1px_var(--ring)] hover:brightness-125">
          <RotateCcw className="size-3.5" /> From the start
        </button>
        <button
          onClick={undo}
          disabled={next === 0}
          title="Undo (Backspace)"
          className="pressable inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-semibold text-ink-2 hover:text-ink disabled:opacity-40"
        >
          <Undo2 className="size-3.5" /> Undo
        </button>
        <span className="ml-auto flex items-center gap-1.5">
          <button
            onClick={() => void save(next)}
            disabled={next === 0 || saving}
            className="pressable inline-flex h-8 items-center gap-1.5 rounded-full bg-accent px-3 text-[12.5px] font-semibold text-on-accent hover:brightness-110 disabled:opacity-40"
          >
            {saving ? <LoaderCircle className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} Keep
          </button>
          <button onClick={() => onDone(false)} title="Leave without changing anything (Esc)" aria-label="Cancel" className="pressable grid size-8 place-items-center rounded-full text-ink-2 hover:bg-white/10 hover:text-ink">
            <X className="size-4" />
          </button>
        </span>
      </div>
      <p className="mt-2 shrink-0 text-[12.5px] font-semibold text-ink-3">
        Press <kbd className="rounded-md bg-white/10 px-1.5 py-0.5 text-[11.5px] text-ink">Space</kbd> as each line starts. {next}/{texts.length}
      </p>
      <div ref={list} className="scrollbar-none relative mt-2 min-h-0 flex-1 overflow-y-auto [mask-image:linear-gradient(to_bottom,transparent,black_8%,black_82%,transparent)]">
        <div className="h-[30%]" />
        {texts.map((text, i) => (
          <div
            key={i}
            ref={(el) => {
              lineRefs.current[i] = el;
            }}
            className={cn(
              "flex items-baseline gap-3 py-[6px] font-display font-semibold leading-[1.17] tracking-[-0.03em] transition-[opacity,font-size] duration-300",
              i === next ? "text-[29px] text-ink" : i < next ? "text-[19px] text-ink opacity-40" : "text-[21px] text-ink opacity-50",
            )}
          >
            <span className="min-w-0 flex-1">{text}</span>
            {i < next && <span className="shrink-0 font-sans text-[12px] font-semibold tabular-nums text-ink-3">{clock(taps[i])}</span>}
          </div>
        ))}
        <div className="h-[55%]" />
      </div>
      <motion.button
        whileTap={{ scale: 0.97 }}
        onClick={tap}
        disabled={next >= texts.length || saving}
        className="mt-3 h-12 shrink-0 rounded-[16px] bg-[linear-gradient(100deg,var(--ramp-1),var(--ramp-2)_55%,var(--ramp-3))] text-[15px] font-bold text-black shadow-[0_12px_30px_-14px_var(--ramp-2)] disabled:opacity-50"
      >
        {next >= texts.length ? "All set" : "Now"}
      </motion.button>
    </div>
  );
}
