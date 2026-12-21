import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { LoaderCircle, MicVocal } from "lucide-react";
import type { LyricLine, Track } from "@shared/types";
import { Artwork } from "@/components/Artwork";
import { Segmented } from "@/components/common";
import { Eyebrow } from "@/components/home/Tile";
import type { KaraokeVoice } from "@/player/engine";
import { getKaraokeWidth, usePlayer } from "@/player/store";
import { artistNames } from "@/lib/format";
import { cn } from "@/lib/cn";
import { activeLine, Dots, FILL, Offset, useSmoothPosition } from "./LyricsView";
import { useLyrics, useLyricsOffset } from "./useLyrics";

// Karaoke: the voice taken out of the song (player/engine.ts) and the words big in the middle of the
// full-screen player. The line being sung fills in as it's sung, the next ones wait below, and dots
// count you in before the first line and through long breaks.

const INTERLUDE = "♪";
/** pauses longer than this get the counting-in dots */
const LONG_PAUSE_S = 6;
/** after the user scrolls, leave the view alone for this long */
const HANDS_OFF_MS = 3500;
/** a song is taken as mono when its sides stay this far below its middle */
const MONO_WIDTH = 0.04;

const VOICES: { value: KaraokeVoice; label: string }[] = [
  { value: "none", label: "No voice" },
  { value: "guide", label: "Guide" },
  { value: "full", label: "Full voice" },
];

/** true once a few seconds of the song show it's mono, so its voice can't be taken out */
function useMonoRecording(trackId: string, removing: boolean): boolean {
  const [mono, setMono] = useState(false);
  useEffect(() => {
    setMono(false);
    if (!removing) return;
    const widths: number[] = [];
    const timer = setInterval(() => {
      const width = getKaraokeWidth();
      if (width === null) return;
      widths.push(width);
      if (widths.length > 8) widths.shift();
      setMono(widths.length >= 6 && widths.every((w) => w < MONO_WIDTH));
    }, 500);
    return () => clearInterval(timer);
  }, [trackId, removing]);
  return mono;
}

function SingAlong({ lines: given, offset }: { lines: LyricLine[]; offset: number }) {
  const seek = usePlayer((s) => s.seek);
  const container = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [active, setActive] = useState(-1);
  const touchedAt = useRef(0);

  // a song that takes a while to start gets counted in from the top
  const lines = useMemo(() => (given[0] && given[0].time > 3 && given[0].text !== INTERLUDE ? [{ time: 0, text: INTERLUDE }, ...given] : given), [given]);
  const pauses = useMemo(() => lines.map((line, i) => (lines[i + 1]?.time ?? line.time + 4) - line.time), [lines]);

  useSmoothPosition(
    useMemo(
      () => (seconds: number) => {
        const time = seconds - offset;
        const index = activeLine(lines, time);
        setActive((prev) => (prev === index ? prev : index));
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

  // the line being sung sits a little above the middle, with what's next below it
  useLayoutEffect(() => {
    const box = container.current;
    const place = (behavior: ScrollBehavior) => {
      const el = lineRefs.current[Math.max(0, active)];
      if (!box || !el || Date.now() - touchedAt.current < HANDS_OFF_MS) return;
      box.scrollTo({ top: el.offsetTop + el.offsetHeight / 2 - box.clientHeight * 0.42, behavior });
    };
    place(active < 0 ? "auto" : "smooth");
    const settle = setTimeout(() => place("smooth"), 560);
    return () => clearTimeout(settle);
  }, [active]);

  return (
    <div
      ref={container}
      onWheel={() => (touchedAt.current = Date.now())}
      onPointerDown={() => (touchedAt.current = Date.now())}
      className="scrollbar-none relative h-full overflow-y-auto px-6 text-center [mask-image:linear-gradient(to_bottom,transparent,black_14%,black_78%,transparent)]"
    >
      <div className="h-[42%]" />
      {lines.map((line, i) => {
        const isActive = i === active;
        const distance = Math.abs(i - Math.max(0, active));
        const isPause = line.text === INTERLUDE;
        if (isPause && pauses[i] < LONG_PAUSE_S && !isActive) {
          return (
            <div
              key={i}
              ref={() => {
                lineRefs.current[i] = null;
              }}
              className="h-4"
            />
          );
        }
        return (
          <button
            key={`${i}-${line.time}`}
            ref={(el) => {
              lineRefs.current[i] = el;
            }}
            onClick={() => seek(line.time + offset + 0.01)}
            className={cn(
              "mx-auto block max-w-[min(1100px,100%)] py-[0.22em] font-display font-bold leading-[1.12] tracking-[-0.035em] text-ink transition-[font-size,opacity,filter] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] [text-wrap:balance]",
              isActive ? "opacity-100" : distance === 1 && i > active ? "opacity-55 hover:opacity-80" : distance <= 2 ? "opacity-30 hover:opacity-70" : "opacity-[0.14] hover:opacity-50",
            )}
            style={{
              fontSize: isActive ? "clamp(38px, 4.6vw, 70px)" : "clamp(22px, 2.5vw, 36px)",
              filter: isActive || distance < 2 || Date.now() - touchedAt.current < HANDS_OFF_MS ? "none" : `blur(${Math.min(3, distance * 0.6)}px)`,
            }}
          >
            {isPause ? (
              isActive ? (
                <span className="inline-flex scale-[1.6]">
                  <Dots />
                </span>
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
      <div className="h-[58%]" />
    </div>
  );
}

/** the full-screen player's middle while karaoke is on */
export function KaraokeStage({ track }: { track: Track }) {
  const state = useLyrics(track);
  const [offset, setOffset] = useLyricsOffset(track.id);
  const voice = usePlayer((s) => s.karaoke) ?? "none";
  const setKaraoke = usePlayer((s) => s.setKaraoke);
  const mono = useMonoRecording(track.id, voice !== "full");
  const lyrics = state.status === "ready" ? state.lyrics : null;

  let words;
  if (state.status === "loading") {
    words = (
      <div className="grid h-full place-items-center text-ink-3">
        <LoaderCircle className="size-7 animate-spin" />
      </div>
    );
  } else if (lyrics?.synced) {
    words = <SingAlong lines={lyrics.synced} offset={offset} />;
  } else if (lyrics?.plain) {
    words = (
      <div className="scrollbar-none h-full overflow-y-auto px-6 pb-[30%] pt-[8%] text-center [mask-image:linear-gradient(to_bottom,transparent,black_8%,black_82%,transparent)]">
        <p className="mx-auto max-w-[900px] whitespace-pre-line font-display text-[clamp(22px,2.4vw,32px)] font-bold leading-snug tracking-[-0.025em] text-ink/85">{lyrics.plain}</p>
      </div>
    );
  } else {
    words = (
      <div className="grid h-full place-items-center px-6 text-center">
        <div>
          <p className="font-display text-[clamp(28px,3vw,40px)] font-bold tracking-[-0.03em] text-ink/85">No lyrics for this one</p>
          <p className="mt-2 text-[14px] font-semibold text-ink-3">{voice === "full" ? "Enjoy the music." : "The voice is still taken out, so you can sing it your way."}</p>
        </div>
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.98, filter: "blur(10px)" }}
      animate={{ opacity: 1, scale: 1, filter: "blur(0px)", transitionEnd: { filter: "none" } }}
      transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
      className="flex h-full min-w-0 flex-1 flex-col items-center"
    >
      <div className="flex shrink-0 items-center gap-3 rounded-full py-1 pl-1 pr-4 glass-control">
        <Artwork src={track.artwork} className="size-10 rounded-full" />
        <div className="min-w-0 leading-tight">
          <Eyebrow className="flex items-center gap-1.5">
            <MicVocal className="size-3" /> Karaoke
          </Eyebrow>
          <div className="max-w-[360px] truncate text-[13.5px] font-semibold">
            {track.title} <span className="font-normal text-ink-2">· {artistNames(track.artists)}</span>
          </div>
        </div>
      </div>

      <div className="relative mt-3 min-h-0 w-full flex-1">{words}</div>

      <div className="mt-3 flex shrink-0 flex-wrap items-center justify-center gap-x-4 gap-y-2">
        <Segmented label="Voice" value={voice} options={VOICES} onChange={(v) => setKaraoke(v)} />
        {lyrics?.synced && <Offset offset={offset} setOffset={setOffset} />}
        <p className="text-[12px] font-semibold text-ink-3">
          {mono && voice !== "full"
            ? "This recording is mono, so its voice can't be taken out."
            : lyrics && !lyrics.synced
              ? "These lyrics aren't time-synced, so sing at your own pace."
              : voice === "full"
                ? "The voice is in. Pick No voice to sing it yourself."
                : "Works best on studio recordings."}
        </p>
      </div>
    </motion.div>
  );
}
