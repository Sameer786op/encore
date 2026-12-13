import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, animate, motion, useReducedMotion } from "motion/react";
import { Download, LoaderCircle, Music, Pause, Play, RotateCcw, Sparkles, X } from "lucide-react";
import type { Rewind, TopSong, Track } from "@shared/types";
import { moodById } from "@shared/moods";
import { classifyScore } from "@shared/matching";
import { Artwork } from "@/components/Artwork";
import { Logo } from "@/components/Logo";
import { usePlayer } from "@/player/store";
import { cn } from "@/lib/cn";
import { friendlyError } from "@/lib/errors";
import { plural } from "@/lib/format";
import { toast } from "@/ui/toast";
import { useView } from "@/ui/view";
import { isThisMonth, monthName, useRewind } from "./store";

// Rewind: a month of your listening as a story over the whole window, one card at a time:
// how long, your song and your artist of the month, when you listened, how it felt, what was new,
// and a poster to keep. Click (or →) to go on, ← to go back, Space to hold, Esc to close.
// It's always dark, whatever the mode: it's lit by your covers, like a film.

const SLIDE_MS = 6500;
const OUT = [0.16, 1, 0.3, 1] as const;
const POSTER = { width: 420, height: 580 };

type Slide = "intro" | "minutes" | "song" | "songs" | "artist" | "rhythm" | "mood" | "new" | "poster";

const minutesOf = (ms: number) => Math.round(ms / 60_000);
const hourName = (hour: number) => new Date(2000, 0, 1, hour).toLocaleTimeString(undefined, { hour: "numeric" });
const dayName = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
};
function duration(ms: number): string {
  const minutes = minutesOf(ms);
  if (minutes < 60) return plural(minutes, "minute");
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${plural(h, "hour")} ${plural(m, "minute")}` : plural(h, "hour");
}

/** a song to play: the one we know, or YouTube Music's match for it */
async function playable(song: TopSong): Promise<Track | null> {
  if (song.track) return song.track;
  const [best] = await window.encore.imports.matchOne(song.source).catch(() => []);
  return best && classifyScore(best.score) !== "missing" ? best.track : null;
}

function slidesFor(data: Rewind): Slide[] {
  const out: Slide[] = ["intro", "minutes"];
  if (data.topSongs[0]) out.push("song");
  if (data.topSongs.length > 2) out.push("songs");
  if (data.topArtists[0]) out.push("artist");
  if (data.totals.plays >= 5) out.push("rhythm");
  if (data.moods.length > 0) out.push("mood");
  if (data.discoveries.count > 0) out.push("new");
  out.push("poster");
  return out;
}

// ---- moving type

/** rises into place out of a blur */
function Rise({ children, delay = 0, className }: { children: ReactNode; delay?: number; className?: string }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 26, filter: "blur(12px)" }}
      animate={{ opacity: 1, y: 0, filter: "blur(0px)", transitionEnd: { filter: "none" } }}
      transition={{ duration: 0.9, delay, ease: OUT }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/** a word set letter by letter */
function Letters({ text, delay = 0, className }: { text: string; delay?: number; className?: string }) {
  return (
    <span aria-label={text} className={cn("inline-block", className)}>
      {[...text].map((ch, i) => (
        <motion.span
          key={i}
          aria-hidden
          initial={{ opacity: 0, y: "0.45em", rotate: 6, filter: "blur(10px)" }}
          animate={{ opacity: 1, y: 0, rotate: 0, filter: "blur(0px)", transitionEnd: { filter: "none" } }}
          transition={{ duration: 0.85, delay: delay + i * 0.045, ease: OUT }}
          className="inline-block whitespace-pre"
        >
          {ch}
        </motion.span>
      ))}
    </span>
  );
}

/** a number counting up from nothing */
function Count({ value, delay = 0, className }: { value: number; delay?: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const still = useReducedMotion();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (still) {
      el.textContent = value.toLocaleString();
      return;
    }
    const controls = animate(0, value, { duration: 1.8, delay, ease: OUT, onUpdate: (v) => (el.textContent = Math.round(v).toLocaleString()) });
    return () => controls.stop();
  }, [value, delay, still]);
  return (
    <span ref={ref} className={cn("tabular-nums", className)}>
      0
    </span>
  );
}

/** the signature gradient across text */
const RAMP_TEXT = "bg-[linear-gradient(100deg,var(--ramp-1),var(--ramp-2)_55%,var(--ramp-3))] bg-clip-text text-transparent";

function Eyebrow({ children, delay = 0 }: { children: ReactNode; delay?: number }) {
  return (
    <Rise delay={delay} className="text-[13px] font-semibold uppercase tracking-[0.22em] text-snow/60">
      {children}
    </Rise>
  );
}

function Cover({ src, className, delay = 0, rotate = 0 }: { src?: string; className?: string; delay?: number; rotate?: number }) {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.7, rotate: rotate - 10, y: 30 }}
      animate={{ opacity: 1, scale: 1, rotate, y: 0 }}
      transition={{ type: "spring", stiffness: 160, damping: 18, delay }}
      className={cn("overflow-hidden shadow-[0_40px_90px_-30px_rgb(0_0_0/0.9),0_0_0_1px_rgb(255_255_255/0.08)]", className)}
    >
      <Artwork src={src} className="size-full" fallback={<Music className="size-1/3 text-snow/50" />} />
    </motion.div>
  );
}

// ---- the cards

function Intro({ data }: { data: Rewind }) {
  const covers = data.topSongs.map((s) => s.track?.artwork).filter((a): a is string => !!a);
  const spots = [
    { className: "left-[7%] top-[16%] size-[150px]", rotate: -8 },
    { className: "right-[9%] top-[12%] size-[184px]", rotate: 7 },
    { className: "bottom-[13%] left-[13%] size-[128px]", rotate: 5 },
    { className: "bottom-[15%] right-[15%] size-[160px]", rotate: -6 },
    { className: "left-[44%] top-[5%] size-[92px]", rotate: 3 },
  ];
  return (
    <div className="relative grid size-full place-items-center">
      {covers.slice(0, spots.length).map((src, i) => (
        <div key={src} className={cn("absolute opacity-80", spots[i].className)}>
          <div className="size-full animate-float" style={{ animationDelay: `${-i * 1.3}s`, animationDuration: `${6 + i}s` }}>
            <Cover src={src} delay={0.5 + i * 0.12} rotate={spots[i].rotate} className="size-full rounded-[22px]" />
          </div>
        </div>
      ))}
      <div className="relative text-center">
        <Rise className="flex items-center justify-center gap-2.5 text-[15px] font-semibold uppercase tracking-[0.3em] text-snow/70">
          <Logo className="size-6" /> Vyse Rewind
        </Rise>
        <h2 className="mt-4 font-display text-[clamp(84px,13vw,200px)] font-bold leading-[0.9] tracking-[-0.06em]">
          <Letters text={monthName(data.year, data.month)} delay={0.15} />
        </h2>
        <Rise delay={0.7} className={cn("font-display text-[clamp(40px,5vw,72px)] font-light leading-none tracking-[-0.04em]", RAMP_TEXT)}>
          {data.year}
        </Rise>
        <Rise delay={1.1} className="mt-8 text-[17px] font-semibold text-snow/70">
          {isThisMonth(data.year, data.month) ? "Your month in music, so far." : "Your month in music."}
        </Rise>
      </div>
    </div>
  );
}

function Minutes({ data }: { data: Rewind }) {
  const before = data.month === 1 ? { year: data.year - 1, month: 12 } : { year: data.year, month: data.month - 1 };
  const change = data.previousMs ? Math.round(((data.totals.ms - data.previousMs) / data.previousMs) * 100) : null;
  const versus =
    change === null
      ? null
      : Math.abs(change) < 5
        ? `About the same as ${monthName(before.year, before.month)}.`
        : `${Math.abs(change)}% ${change > 0 ? "more" : "less"} than ${monthName(before.year, before.month)}${isThisMonth(data.year, data.month) ? " so far" : ""}.`;
  return (
    <div className="grid size-full place-items-center text-center">
      <div>
        <Eyebrow>{isThisMonth(data.year, data.month) ? "So far, you've listened for" : "You listened for"}</Eyebrow>
        <Rise delay={0.2} className={cn("mt-3 font-display text-[clamp(110px,17vw,260px)] font-bold leading-[0.86] tracking-[-0.06em]", RAMP_TEXT)}>
          <Count value={minutesOf(data.totals.ms)} delay={0.2} />
        </Rise>
        <Rise delay={0.45} className="font-display text-[clamp(30px,3.4vw,46px)] font-semibold tracking-[-0.03em]">
          minutes
        </Rise>
        <div className="mt-9 flex flex-wrap justify-center gap-2.5">
          {[plural(data.totals.days, "day"), plural(data.totals.plays, "play"), plural(data.totals.songs, "song"), plural(data.totals.artists, "artist")].map((text, i) => (
            <Rise key={text} delay={0.8 + i * 0.1} className="rounded-full bg-snow/[0.08] px-4 py-2 text-[15px] font-semibold text-snow/85 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.1)]">
              {text}
            </Rise>
          ))}
        </div>
        {versus && (
          <Rise delay={1.3} className="mt-6 text-[17px] font-semibold text-snow/65">
            {versus}
          </Rise>
        )}
      </div>
    </div>
  );
}

function PlayButton({ label, onPlay }: { label: string; onPlay: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        setBusy(true);
        void onPlay().finally(() => setBusy(false));
      }}
      className="pressable inline-flex items-center gap-2 rounded-full bg-snow px-5 py-2.5 text-[14px] font-semibold text-black shadow-[0_10px_30px_-10px_rgb(255_255_255/0.5)] hover:bg-snow/90"
    >
      {busy ? <LoaderCircle className="size-4 animate-spin" /> : <Play className="size-4" fill="currentColor" strokeWidth={0} />}
      {label}
    </button>
  );
}

const playSong = async (song: TopSong) => {
  const track = await playable(song);
  if (!track) return toast(`Couldn't find "${song.title}" on YouTube Music`, { kind: "error" });
  usePlayer.getState().playTracks([track], 0, { kind: "track", label: track.title, id: track.id });
};

function SongOfTheMonth({ data }: { data: Rewind }) {
  const song = data.topSongs[0];
  return (
    <div className="grid size-full place-items-center">
      <div className="flex flex-col items-center text-center">
        <Eyebrow>Your song of the month</Eyebrow>
        <Cover src={song.track?.artwork} delay={0.15} rotate={-3} className="mt-7 size-[min(40vh,340px)] rounded-[30px]" />
        <Rise delay={0.5} className="mt-8 line-clamp-2 max-w-[820px] font-display text-[clamp(38px,5vw,68px)] font-bold leading-[1] tracking-[-0.045em]">
          {song.title}
        </Rise>
        <Rise delay={0.62} className="mt-2 text-[19px] font-semibold text-snow/70">
          {song.artist}
        </Rise>
        <Rise delay={0.8} className="mt-5 flex items-center gap-3">
          <span className={cn("font-display text-[22px] font-bold", RAMP_TEXT)}>{plural(song.plays, "play")}</span>
          <span className="text-snow/40">·</span>
          <span className="text-[16px] font-semibold text-snow/70">{duration(song.ms)}</span>
        </Rise>
        <Rise delay={1} className="mt-7">
          <PlayButton label="Play it" onPlay={() => playSong(song)} />
        </Rise>
      </div>
    </div>
  );
}

function OnRepeat({ data }: { data: Rewind }) {
  return (
    <div className="grid size-full place-items-center">
      <div className="w-[min(680px,90%)]">
        <Eyebrow>On repeat</Eyebrow>
        <Rise delay={0.1} className="mt-2 font-display text-[clamp(44px,5.5vw,76px)] font-bold leading-none tracking-[-0.05em]">
          Your top songs
        </Rise>
        <div className="mt-8 flex flex-col gap-2">
          {data.topSongs.map((song, i) => (
            <motion.div
              key={song.key}
              initial={{ opacity: 0, x: 60, filter: "blur(10px)" }}
              animate={{ opacity: 1, x: 0, filter: "blur(0px)", transitionEnd: { filter: "none" } }}
              transition={{ duration: 0.8, delay: 0.35 + i * 0.12, ease: OUT }}
              className="grid grid-cols-[44px_64px_minmax(0,1fr)_auto] items-center gap-4 rounded-[20px] bg-snow/[0.05] p-2.5 pr-5 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.07)]"
            >
              <span className={cn("text-center font-display text-[30px] font-bold tabular-nums", i === 0 ? RAMP_TEXT : "text-snow/45")}>{i + 1}</span>
              <Artwork src={song.track?.artwork} className="size-16 rounded-[14px]" fallback={<Music className="size-5 text-snow/40" />} />
              <div className="min-w-0">
                <div className="truncate text-[18px] font-bold">{song.title}</div>
                <div className="truncate text-[14px] font-semibold text-snow/60">{song.artist}</div>
              </div>
              <span className="text-[14px] font-semibold tabular-nums text-snow/60">{plural(song.plays, "play")}</span>
            </motion.div>
          ))}
        </div>
      </div>
    </div>
  );
}

function ArtistOfTheMonth({ data }: { data: Rewind }) {
  const [top, ...rest] = data.topArtists;
  return (
    <div className="grid size-full place-items-center">
      <div className="flex flex-col items-center text-center">
        <Eyebrow>Your artist of the month</Eyebrow>
        <div className="relative mt-8">
          <motion.span
            aria-hidden
            initial={{ opacity: 0, scale: 0.6 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 1.4, ease: OUT }}
            className="absolute -inset-8 rounded-full bg-[conic-gradient(from_180deg,var(--ramp-1),var(--ramp-2),var(--ramp-3),var(--ramp-1))] opacity-60 blur-2xl"
          />
          <Cover src={top.artwork} delay={0.15} className="relative size-[min(34vh,290px)] rounded-full" />
        </div>
        <h2 className="mt-9 max-w-[90vw] font-display text-[clamp(52px,7vw,104px)] font-bold leading-[0.95] tracking-[-0.05em]">
          <Letters text={top.name} delay={0.45} />
        </h2>
        <Rise delay={0.9} className="mt-4 text-[17px] font-semibold text-snow/70">
          {plural(top.plays, "play")} · {duration(top.ms)}
        </Rise>
        {rest.length > 0 && (
          <div className="mt-8 flex flex-wrap justify-center gap-2">
            {rest.map((artist, i) => (
              <Rise key={artist.name} delay={1.15 + i * 0.1} className="flex items-center gap-2 rounded-full bg-snow/[0.07] py-1 pl-1 pr-4 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]">
                <Artwork src={artist.artwork} className="size-8 rounded-full" fallback={<Music className="size-3.5 text-snow/40" />} />
                <span className="text-[14px] font-semibold">
                  <span className="text-snow/45">{i + 2}</span> {artist.name}
                </span>
              </Rise>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function persona(hour: number): string {
  if (hour >= 22 || hour < 4) return "A night owl";
  if (hour < 10) return "An early riser";
  if (hour < 17) return "Music through the day";
  return "Evenings were for music";
}

function Rhythm({ data }: { data: Rewind }) {
  const max = Math.max(1, ...data.hours);
  const peak = data.hours.indexOf(Math.max(...data.hours));
  return (
    <div className="grid size-full place-items-center">
      <div className="w-[min(860px,90%)]">
        <Eyebrow>When you listened</Eyebrow>
        <Rise delay={0.1} className="mt-2 font-display text-[clamp(48px,6vw,84px)] font-bold leading-none tracking-[-0.05em] [text-wrap:balance]">
          {persona(peak)}
        </Rise>
        <Rise delay={0.25} className="mt-4 text-[18px] font-semibold text-snow/70">
          Most often around {hourName(peak)}.
        </Rise>
        <div className="mt-10 flex h-[min(30vh,240px)] items-end gap-[6px]">
          {data.hours.map((count, hour) => (
            <motion.div
              key={hour}
              initial={{ scaleY: 0, opacity: 0 }}
              animate={{ scaleY: 1, opacity: 1 }}
              transition={{ type: "spring", stiffness: 140, damping: 18, delay: 0.45 + hour * 0.03 }}
              title={`${hourName(hour)}: ${plural(count, "play")}`}
              className={cn(
                "flex-1 origin-bottom rounded-[7px]",
                hour === peak ? "bg-[linear-gradient(to_top,var(--ramp-1),var(--ramp-2),var(--ramp-3))] shadow-[0_0_30px_-6px_var(--ramp-2)]" : count > 0 ? "bg-snow/25" : "bg-snow/[0.08]",
              )}
              style={{ height: count > 0 ? `max(10px, ${(count / max) * 100}%)` : "4px" }}
            />
          ))}
        </div>
        <div className="mt-3 grid grid-cols-4 text-[12.5px] font-semibold text-snow/45">
          {[0, 6, 12, 18].map((h) => (
            <span key={h}>{hourName(h)}</span>
          ))}
        </div>
        {data.bestDay && (
          <Rise delay={1.3} className="mt-8 text-[17px] font-semibold text-snow/75">
            Your biggest day was {dayName(data.bestDay.date)}: <span className={RAMP_TEXT}>{duration(data.bestDay.ms)}</span>.
          </Rise>
        )}
      </div>
    </div>
  );
}

function Mood({ data }: { data: Rewind }) {
  const [top, ...others] = data.moods;
  const mood = moodById(top.id);
  const [light, mid, deep] = mood.colors;
  return (
    <div className="relative grid size-full place-items-center">
      <motion.div
        aria-hidden
        initial={{ opacity: 0, scale: 0.5 }}
        animate={{ opacity: 0.85, scale: [1, 1.08, 1] }}
        transition={{ opacity: { duration: 1.2 }, scale: { duration: 7, repeat: Infinity, ease: "easeInOut" } }}
        className="absolute size-[min(70vh,620px)] rounded-full blur-[60px]"
        style={{ background: `radial-gradient(circle at 35% 30%, ${light}, ${mid} 45%, ${deep} 75%, transparent 76%)` }}
      />
      <div className="relative text-center">
        <Eyebrow>Your month felt</Eyebrow>
        <h2
          className="mt-4 bg-clip-text px-[0.08em] pb-[0.08em] font-display text-[clamp(90px,14vw,220px)] font-bold leading-[0.9] tracking-[-0.06em] text-transparent drop-shadow-[0_10px_40px_rgb(0_0_0/0.25)]"
          style={{ backgroundImage: `linear-gradient(110deg, #fff, ${light} 35%, #fff 70%)` }}
        >
          <Letters text={mood.name} delay={0.25} />
        </h2>
        <Rise delay={0.9} className="mt-3 text-[18px] font-semibold text-snow/80">
          {top.share >= 0.995 ? "It fits everything you played most." : `It fits ${Math.round(top.share * 100)}% of what you played most.`}
        </Rise>
        {others.length > 0 && (
          <div className="mt-7 flex items-center justify-center gap-2.5">
            <Rise delay={1.1} className="text-[14px] font-semibold text-snow/60">
              And
            </Rise>
            {others.map((m, i) => (
              <Rise key={m.id} delay={1.15 + i * 0.12} className="flex items-center gap-2 rounded-full bg-black/25 px-4 py-2 text-[15px] font-semibold backdrop-blur-md">
                <span className="size-2.5 rounded-full" style={{ background: moodById(m.id).colors[1] }} />
                {moodById(m.id).name}
              </Rise>
            ))}
          </div>
        )}
        <Rise delay={1.5} className="mt-8 text-[13px] font-semibold text-snow/50">
          From the moods YouTube Music gives your most-played songs.
        </Rise>
      </div>
    </div>
  );
}

function NewToYou({ data }: { data: Rewind }) {
  const top = data.discoveries.top;
  return (
    <div className="grid size-full place-items-center text-center">
      <div className="flex flex-col items-center">
        <Eyebrow>New to you</Eyebrow>
        <Rise delay={0.15} className={cn("mt-3 font-display text-[clamp(110px,16vw,240px)] font-bold leading-[0.86] tracking-[-0.06em]", RAMP_TEXT)}>
          <Count value={data.discoveries.count} delay={0.15} />
        </Rise>
        <Rise delay={0.4} className="font-display text-[clamp(26px,3vw,40px)] font-semibold tracking-[-0.03em]">
          {data.discoveries.count === 1 ? "song you'd never played before" : "songs you'd never played before"}
        </Rise>
        {top && (
          <Rise delay={0.9} className="mt-10 flex items-center gap-4 rounded-[24px] bg-snow/[0.06] p-3 pr-6 text-left shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]">
            <Artwork src={top.track?.artwork} className="size-20 rounded-[16px]" fallback={<Music className="size-6 text-snow/40" />} />
            <div className="min-w-0">
              <div className="text-[12px] font-semibold uppercase tracking-[0.18em] text-snow/50">Your best find</div>
              <div className="mt-1 max-w-[420px] truncate text-[20px] font-bold">{top.title}</div>
              <div className="truncate text-[14px] font-semibold text-snow/60">
                {top.artist} · {plural(top.plays, "play")}
              </div>
            </div>
          </Rise>
        )}
      </div>
    </div>
  );
}

/** the month's 24 hours as a small bar strip, the busiest lit */
function PosterRhythm({ hours }: { hours: number[] }) {
  const max = Math.max(1, ...hours);
  const peak = hours.indexOf(Math.max(...hours));
  return (
    <div className="mt-auto pt-5">
      <div className="flex items-baseline justify-between text-[10.5px] font-bold uppercase tracking-[0.22em] text-snow/50">
        <span>Your hours</span>
        <span className="normal-case tracking-normal text-snow/60">most around {hourName(peak)}</span>
      </div>
      <div className="mt-2.5 flex h-[46px] items-end gap-[3px]">
        {hours.map((count, hour) => (
          <span
            key={hour}
            className={cn("flex-1 rounded-[3px]", hour === peak ? "bg-[linear-gradient(to_top,var(--ramp-1),var(--ramp-2),var(--ramp-3))]" : count > 0 ? "bg-snow/30" : "bg-snow/10")}
            style={{ height: count > 0 ? `max(5px, ${(count / max) * 100}%)` : "2px" }}
          />
        ))}
      </div>
    </div>
  );
}

/** the card to keep: drawn at a fixed size so the saved image always looks the same */
function PosterCard({ data, cardRef }: { data: Rewind; cardRef: React.Ref<HTMLDivElement> }) {
  const song = data.topSongs[0];
  const artist = data.topArtists[0];
  const mood = data.moods[0] ? moodById(data.moods[0].id) : null;
  return (
    <div
      ref={cardRef}
      className="relative isolate flex flex-col overflow-hidden rounded-[34px] bg-[#0d0806] p-8 text-snow shadow-[0_50px_120px_-40px_rgb(0_0_0/0.95),0_0_0_1px_rgb(255_255_255/0.1)]"
      style={{
        width: POSTER.width,
        height: POSTER.height,
        backgroundImage:
          "radial-gradient(90% 60% at 100% 0%, color-mix(in srgb, var(--ramp-2) 55%, transparent), transparent 70%), radial-gradient(80% 60% at 0% 100%, color-mix(in srgb, var(--ramp-1) 70%, transparent), transparent 70%), radial-gradient(50% 40% at 100% 100%, color-mix(in srgb, var(--ramp-3) 40%, transparent), transparent 72%)",
      }}
    >
      <span aria-hidden className="grain absolute inset-0 -z-[1]" style={{ opacity: 0.35 }} />
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.28em] text-snow/75">
          <Logo className="size-5" /> Vyse Rewind
        </span>
        <span className="text-[12px] font-bold tabular-nums text-snow/60">{data.year}</span>
      </div>
      <div className="mt-6 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="font-display text-[52px] font-bold leading-[0.92] tracking-[-0.055em]">{monthName(data.year, data.month)}</div>
          <div className={cn("mt-3 font-display text-[58px] font-bold leading-none tracking-[-0.05em] tabular-nums", RAMP_TEXT)}>{minutesOf(data.totals.ms).toLocaleString()}</div>
          <div className="mt-1 text-[13px] font-semibold text-snow/70">minutes{isThisMonth(data.year, data.month) ? " so far" : ""}</div>
        </div>
        {song && (
          <div className="mt-1 size-[112px] shrink-0 rotate-[5deg] overflow-hidden rounded-[20px] shadow-[0_18px_40px_-12px_rgb(0_0_0/0.8),0_0_0_1px_rgb(255_255_255/0.12)]">
            <Artwork src={song.track?.artwork} className="size-full" fallback={<Music className="size-6 text-snow/40" />} />
          </div>
        )}
      </div>
      <div className="mt-6 text-[10.5px] font-bold uppercase tracking-[0.22em] text-snow/50">Top songs</div>
      <div className="mt-2 flex flex-col gap-[7px]">
        {data.topSongs.map((s, i) => (
          <div key={s.key} className="grid grid-cols-[18px_minmax(0,1fr)] items-baseline gap-2">
            <span className={cn("font-display text-[14px] font-bold tabular-nums", i === 0 ? RAMP_TEXT : "text-snow/45")}>{i + 1}</span>
            <span className="truncate text-[14.5px] font-semibold">
              {s.title} <span className="font-medium text-snow/55">· {s.artist}</span>
            </span>
          </div>
        ))}
      </div>
      {data.totals.plays >= 5 && <PosterRhythm hours={data.hours} />}
      <div className={cn("grid grid-cols-3 gap-3 border-t border-snow/10 pt-5", data.totals.plays >= 5 ? "mt-5" : "mt-auto")}>
        <div className="min-w-0">
          <div className="text-[10px] font-bold uppercase tracking-[0.2em] text-snow/45">Top artist</div>
          <div className="mt-1 truncate text-[14px] font-bold">{artist?.name ?? "None yet"}</div>
        </div>
        <div className="min-w-0">
          <div className="text-[10px] font-bold uppercase tracking-[0.2em] text-snow/45">Mood</div>
          <div className="mt-1 flex items-center gap-1.5 truncate text-[14px] font-bold">
            {mood && <span className="size-2 shrink-0 rounded-full" style={{ background: mood.colors[1] }} />}
            {mood?.name ?? "Mixed"}
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-[10px] font-bold uppercase tracking-[0.2em] text-snow/45">Listened</div>
          <div className="mt-1 truncate text-[14px] font-bold">{plural(data.totals.days, "day")}</div>
        </div>
      </div>
    </div>
  );
}

function Poster({ data, onReplay }: { data: Rewind; onReplay: () => void }) {
  const card = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [saving, setSaving] = useState(false);
  useLayoutEffect(() => {
    const fit = () => setScale(Math.min(1, (window.innerHeight - 210) / POSTER.height, (window.innerWidth - 80) / POSTER.width));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  const save = async () => {
    const el = card.current;
    if (!el) return;
    setSaving(true);
    try {
      const { x, y, width, height } = el.getBoundingClientRect();
      const path = await window.encore.history.saveRewindImage({ x, y, width, height }, `Vyse Rewind ${monthName(data.year, data.month)} ${data.year}`);
      if (path) toast("Saved your Rewind", { action: { label: "Show in folder", run: () => void window.encore.history.showRewindImage() } });
    } catch (err) {
      toast(friendlyError(err, "Couldn't save the picture"), { kind: "error" });
    } finally {
      setSaving(false);
    }
  };

  const playAll = async () => {
    const tracks = (await Promise.all(data.topSongs.map(playable))).filter((t): t is Track => !!t);
    if (tracks.length === 0) return toast("Couldn't find these songs on YouTube Music", { kind: "error" });
    usePlayer.getState().playTracks(tracks, 0, { kind: "history", label: `Rewind: ${monthName(data.year, data.month)}`, id: `rewind-${data.year}-${data.month}` });
  };

  return (
    <div className="grid size-full place-items-center">
      <div className="flex flex-col items-center">
        <motion.div
          initial={{ opacity: 0, y: 40, rotate: -4, scale: 0.9 }}
          animate={{ opacity: 1, y: 0, rotate: 0, scale: 1 }}
          transition={{ type: "spring", stiffness: 120, damping: 18 }}
          style={{ width: POSTER.width * scale, height: POSTER.height * scale }}
        >
          <div style={{ transform: `scale(${scale})`, transformOrigin: "top left" }}>
            <PosterCard data={data} cardRef={card} />
          </div>
        </motion.div>
        <Rise delay={0.5} className="mt-7 flex flex-wrap justify-center gap-2.5">
          <button
            onClick={(e) => {
              e.stopPropagation();
              void save();
            }}
            disabled={saving}
            className="pressable inline-flex items-center gap-2 rounded-full bg-snow px-5 py-2.5 text-[14px] font-semibold text-black hover:bg-snow/90 disabled:opacity-60"
          >
            {saving ? <LoaderCircle className="size-4 animate-spin" /> : <Download className="size-4" />}
            Save as image
          </button>
          <PlainButton onClick={() => void playAll()} icon={<Play className="size-4" fill="currentColor" strokeWidth={0} />}>
            Play your top songs
          </PlainButton>
          <PlainButton onClick={onReplay} icon={<RotateCcw className="size-4" />}>
            Watch again
          </PlainButton>
        </Rise>
      </div>
    </div>
  );
}

function PlainButton({ children, icon, onClick }: { children: ReactNode; icon: ReactNode; onClick: () => void }) {
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="pressable inline-flex items-center gap-2 rounded-full bg-snow/[0.1] px-5 py-2.5 text-[14px] font-semibold text-snow shadow-[inset_0_0_0_1px_rgb(255_255_255/0.12)] hover:bg-snow/[0.16]"
    >
      {icon}
      {children}
    </button>
  );
}

// ---- the story around the cards

/** the cover behind a card: the song or artist it's about, blurred into light */
function backdropFor(slide: Slide, data: Rewind): string | undefined {
  if (slide === "artist") return data.topArtists[0]?.artwork;
  if (slide === "new") return data.discoveries.top?.track?.artwork ?? data.topSongs[0]?.track?.artwork;
  if (slide === "mood" || slide === "rhythm") return undefined;
  return data.topSongs[0]?.track?.artwork;
}

function Story({ data }: { data: Rewind }) {
  const close = useRewind((s) => s.close);
  const slides = useMemo(() => slidesFor(data), [data]);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [held, setHeld] = useState(false);
  const bar = useRef<HTMLSpanElement>(null);
  const running = useRef<Animation | null>(null);
  const pressedAt = useRef(0);
  const slide = slides[index];
  const last = index === slides.length - 1;

  const go = useCallback((step: number) => setIndex((i) => Math.min(slides.length - 1, Math.max(0, i + step))), [slides.length]);

  // each card runs its own clock, shown filling in at the top
  useEffect(() => {
    const el = bar.current;
    if (!el || last) return;
    const clock = el.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], { duration: SLIDE_MS, easing: "linear", fill: "forwards" });
    clock.onfinish = () => go(1);
    running.current = clock;
    return () => {
      running.current = null;
      clock.cancel();
    };
  }, [index, last, go]);
  useEffect(() => {
    const clock = running.current;
    if (!clock || clock.playState === "finished" || clock.playState === "idle") return;
    if (paused || held) clock.pause();
    else clock.play();
  }, [paused, held, index]);

  // the story's keys come first while it's open; letters don't reach the app's shortcuts underneath
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      // Enter and Space press a focused button, as anywhere else; the app's shortcuts still don't hear them
      if ((e.key === "Enter" || e.key === " ") && e.target instanceof Element && e.target.closest("[data-rewind] button")) {
        e.stopImmediatePropagation();
        return;
      }
      const handled = ["ArrowRight", "ArrowLeft", "Escape", " ", "Enter"].includes(e.key) || e.key.length === 1;
      if (!handled) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === "ArrowRight" || e.key === "Enter") go(1);
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "Escape") close();
      else if (e.key === " ") setPaused((p) => !p);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [go, close]);

  const backdrop = backdropFor(slide, data);

  return (
    <div
      className="absolute inset-0 select-none"
      onPointerDown={() => {
        pressedAt.current = Date.now();
        setHeld(true);
      }}
      onPointerUp={() => setHeld(false)}
      onPointerLeave={() => setHeld(false)}
      onClick={(e) => {
        // a long press only held the story still
        if (Date.now() - pressedAt.current > 350 || last) return;
        go(e.clientX < window.innerWidth * 0.3 ? -1 : 1);
      }}
    >
      {/* light from the cover the card is about */}
      <AnimatePresence>
        {backdrop && (
          <motion.img
            key={backdrop}
            src={backdrop}
            alt=""
            aria-hidden
            initial={{ opacity: 0, scale: 1.3 }}
            animate={{ opacity: 0.55, scale: 1.15 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 1.2, ease: OUT }}
            className="pointer-events-none absolute inset-0 size-full object-cover blur-[90px] saturate-150"
          />
        )}
      </AnimatePresence>
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(120%_90%_at_50%_120%,rgb(var(--accent-rgb)/0.35),transparent_60%),linear-gradient(to_bottom,rgb(0_0_0/0.35),rgb(0_0_0/0.55))]" />
      <span aria-hidden className="grain pointer-events-none absolute inset-0" style={{ opacity: 0.3 }} />

      <AnimatePresence mode="wait">
        <motion.section
          key={slide}
          aria-label={slide}
          data-slide={slide}
          initial={{ opacity: 1 }}
          exit={{ opacity: 0, scale: 1.03, filter: "blur(14px)" }}
          transition={{ duration: 0.3, ease: "easeIn" }}
          className="absolute inset-x-0 bottom-0 top-[86px] pb-10"
        >
          {slide === "intro" && <Intro data={data} />}
          {slide === "minutes" && <Minutes data={data} />}
          {slide === "song" && <SongOfTheMonth data={data} />}
          {slide === "songs" && <OnRepeat data={data} />}
          {slide === "artist" && <ArtistOfTheMonth data={data} />}
          {slide === "rhythm" && <Rhythm data={data} />}
          {slide === "mood" && <Mood data={data} />}
          {slide === "new" && <NewToYou data={data} />}
          {slide === "poster" && <Poster data={data} onReplay={() => setIndex(0)} />}
        </motion.section>
      </AnimatePresence>

      {/* the clocks, and the buttons */}
      <div className="absolute inset-x-0 top-0 px-8 pt-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex gap-1.5">
          {slides.map((s, i) => (
            <span key={s} className="h-[3px] flex-1 overflow-hidden rounded-full bg-snow/20">
              <span
                ref={i === index ? bar : undefined}
                className="block h-full origin-left rounded-full bg-snow"
                style={{ transform: i < index || (i === index && last) ? "scaleX(1)" : "scaleX(0)" }}
              />
            </span>
          ))}
        </div>
        <div className="mt-4 flex items-center justify-between">
          <span className="flex items-center gap-2 text-[13px] font-semibold text-snow/70">
            <Sparkles className="size-4" />
            Rewind · {monthName(data.year, data.month)} {data.year}
          </span>
          <div className="flex items-center gap-1">
            {!last && (
              <button
                onClick={() => setPaused((p) => !p)}
                aria-label={paused ? "Carry on" : "Hold"}
                title={paused ? "Carry on (Space)" : "Hold (Space)"}
                className="pressable grid size-9 place-items-center rounded-full text-snow/80 hover:bg-snow/10 hover:text-snow"
              >
                {paused ? <Play className="size-4" fill="currentColor" strokeWidth={0} /> : <Pause className="size-4" fill="currentColor" strokeWidth={0} />}
              </button>
            )}
            <button onClick={close} aria-label="Close Rewind" title="Close (Esc)" className="pressable grid size-9 place-items-center rounded-full text-snow/80 hover:bg-snow/10 hover:text-snow">
              <X className="size-5" />
            </button>
          </div>
        </div>
      </div>
      {index === 0 && (
        <Rise delay={1.8} className="pointer-events-none absolute inset-x-0 bottom-7 text-center text-[13px] font-semibold text-snow/45">
          Click or press → to go on · Space holds it · Esc closes
        </Rise>
      )}
    </div>
  );
}

/** mounted once at the top of the app */
export function RewindStory() {
  const open = useRewind((s) => s.open);
  const data = useRewind((s) => s.data);
  const root = useRef<HTMLDivElement>(null);
  const isOpen = !!open;

  // the story takes the keyboard focus while it's open, and gives it back where it was
  useEffect(() => {
    if (!isOpen) return;
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    root.current?.focus({ preventScroll: true });
    return () => {
      // after the app underneath is shown again, or there's nothing to focus
      setTimeout(() => before?.isConnected && before.focus({ preventScroll: true }), 60);
    };
  }, [isOpen]);

  // nothing under the story needs drawing while it covers the window
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => useView.setState({ covered: true }), 700);
    return () => {
      clearTimeout(timer);
      useView.setState((s) => ({ covered: s.fullscreen && s.covered }));
    };
  }, [open]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="rewind"
          ref={root}
          tabIndex={-1}
          data-rewind=""
          role="dialog"
          aria-modal
          aria-label={`Rewind: ${monthName(open.year, open.month)} ${open.year}`}
          initial={{ opacity: 0, scale: 1.04, filter: "blur(16px)" }}
          animate={{ opacity: 1, scale: 1, filter: "blur(0px)", transitionEnd: { filter: "none" } }}
          exit={{ opacity: 0, scale: 0.98, filter: "blur(12px)" }}
          transition={{ duration: 0.6, ease: OUT }}
          className="fixed inset-0 z-[35] overflow-hidden bg-[#070504] text-snow outline-none"
        >
          {data ? (
            <Story data={data} />
          ) : (
            <div className="grid size-full place-items-center">
              <div className="flex flex-col items-center gap-5">
                <motion.div animate={{ scale: [1, 1.08, 1], opacity: [0.85, 1, 0.85] }} transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }}>
                  <Logo className="size-14" />
                </motion.div>
                <div className="text-[15px] font-semibold text-snow/70">Rewinding {monthName(open.year, open.month)}…</div>
              </div>
              <button
                onClick={() => useRewind.getState().close()}
                aria-label="Close Rewind"
                className="pressable absolute right-8 top-5 grid size-9 place-items-center rounded-full text-snow/80 hover:bg-snow/10"
              >
                <X className="size-5" />
              </button>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
