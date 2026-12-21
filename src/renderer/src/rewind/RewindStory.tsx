import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, animate, motion, useReducedMotion } from "motion/react";
import { Flame, LoaderCircle, Music, Pause, Play, RotateCcw, Share2, Sparkles, X } from "lucide-react";
import type { Rewind, TopSong, Track } from "@shared/types";
import { moodById } from "@shared/moods";
import { classifyScore } from "@shared/matching";
import { Artwork } from "@/components/Artwork";
import { Logo } from "@/components/Logo";
import { usePlayer } from "@/player/store";
import { cn } from "@/lib/cn";
import { plural } from "@/lib/format";
import { toast } from "@/ui/toast";
import { useView } from "@/ui/view";
import { SharePanel } from "./SharePanel";
import { useShareCard } from "./shareCard";
import { isThisYear, monthName, periodName, useRewind } from "./store";

// Highlights: a month of your listening as a story over the whole window, one card at a time: how long,
// your song and your artist of the month, when you listened, how it felt, what was new, and a picture to
// share. The year's Wrap tells the same story bigger, with the year month by month, your longest run of
// days and the song it started with. Click (or →) to go on, ← to go back, Space to hold, Esc to close.
// It's always dark, whatever the mode: it's lit by your covers, like a film.

const SLIDE_MS = 6500;
const OUT = [0.16, 1, 0.3, 1] as const;

type Slide = "intro" | "minutes" | "months" | "song" | "songs" | "artist" | "streak" | "rhythm" | "mood" | "new" | "first" | "share";

const minutesOf = (ms: number) => Math.round(ms / 60_000);
const hourName = (hour: number) => new Date(2000, 0, 1, hour).toLocaleTimeString(undefined, { hour: "numeric" });
const dayName = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
};
const shortDay = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: "numeric", month: "long" });
};
/** "month" or "year", for the cards' words */
const span = (data: Rewind) => (data.month === 0 ? "year" : "month");
/** a Wrap made on 31 December, still counting */
const counting = (data: Rewind) => data.month === 0 && isThisYear(data.year);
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
  const year = data.month === 0;
  const out: Slide[] = ["intro", "minutes"];
  if (year && (data.months ?? []).filter((ms) => ms > 0).length >= 2) out.push("months");
  if (data.topSongs[0]) out.push("song");
  if (data.topSongs.length > 2) out.push("songs");
  if (data.topArtists[0]) out.push("artist");
  if (year && data.streak && data.streak.days >= 2) out.push("streak");
  if (data.totals.plays >= 5) out.push("rhythm");
  if (data.moods.length > 0) out.push("mood");
  if (data.discoveries.count > 0) out.push("new");
  if (year && data.firstSong) out.push("first");
  out.push("share");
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
          <Logo className="size-6" /> {data.month ? "Vyse Highlights" : "Vyse Wrap"}
        </Rise>
        <h2 className="mt-4 font-display text-[clamp(84px,13vw,200px)] font-bold leading-[0.9] tracking-[-0.06em]">
          <Letters text={periodName(data.year, data.month)} delay={0.15} />
        </h2>
        <Rise delay={0.7} className={cn("font-display text-[clamp(40px,5vw,72px)] font-light leading-none tracking-[-0.04em]", RAMP_TEXT)}>
          {data.month ? data.year : "wrapped up"}
        </Rise>
        <Rise delay={1.1} className="mt-8 text-[17px] font-semibold text-snow/70">
          {data.month ? "Your month in music." : counting(data) ? "Your year in music, so far." : "Your year in music."}
        </Rise>
      </div>
    </div>
  );
}

function Minutes({ data }: { data: Rewind }) {
  const before = data.month === 0 ? String(data.year - 1) : data.month === 1 ? monthName(data.year - 1, 12) : monthName(data.year, data.month - 1);
  const change = data.previousMs ? Math.round(((data.totals.ms - data.previousMs) / data.previousMs) * 100) : null;
  const versus =
    change === null ? null : Math.abs(change) < 5 ? `About the same as ${before}.` : `${Math.abs(change).toLocaleString()}% ${change > 0 ? "more" : "less"} than ${before}${counting(data) ? " so far" : ""}.`;
  return (
    <div className="grid size-full place-items-center text-center">
      <div>
        <Eyebrow>{data.month ? "You listened for" : counting(data) ? "So far this year, you've listened for" : `In ${data.year}, you listened for`}</Eyebrow>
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
        <Eyebrow>Your song of the {span(data)}</Eyebrow>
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
  // a year's ten fill two columns, read down the first one, then the second
  const two = data.topSongs.length > 5;
  return (
    <div className="grid size-full place-items-center">
      <div className={two ? "w-[min(1180px,92%)]" : "w-[min(680px,90%)]"}>
        <Eyebrow>On repeat</Eyebrow>
        <Rise delay={0.1} className="mt-2 font-display text-[clamp(44px,5.5vw,76px)] font-bold leading-none tracking-[-0.05em]">
          {two ? `Your top ${data.topSongs.length} of ${data.year}` : "Your top songs"}
        </Rise>
        <div className={cn("mt-8 gap-2", two ? "grid grid-flow-col grid-cols-2 grid-rows-5 gap-x-4" : "flex flex-col")}>
          {data.topSongs.map((song, i) => (
            <motion.div
              key={song.key}
              initial={{ opacity: 0, x: 60, filter: "blur(10px)" }}
              animate={{ opacity: 1, x: 0, filter: "blur(0px)", transitionEnd: { filter: "none" } }}
              transition={{ duration: 0.8, delay: 0.35 + i * (two ? 0.08 : 0.12), ease: OUT }}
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
        <Eyebrow>Your artist of the {span(data)}</Eyebrow>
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
        {data.bestDay && data.month !== 0 && (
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
        <Eyebrow>Your {span(data)} felt</Eyebrow>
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

/** the year month by month: a bar for each, the biggest lit */
function Months({ data }: { data: Rewind }) {
  const months = data.months ?? [];
  const max = Math.max(1, ...months);
  const peak = months.indexOf(Math.max(...months));
  return (
    <div className="grid size-full place-items-center">
      <div className="w-[min(900px,90%)]">
        <Eyebrow>Your year, month by month</Eyebrow>
        <Rise delay={0.1} className="mt-2 font-display text-[clamp(48px,6vw,84px)] font-bold leading-none tracking-[-0.05em] [text-wrap:balance]">
          {monthName(data.year, peak + 1)} was your month
        </Rise>
        <Rise delay={0.25} className="mt-4 text-[18px] font-semibold text-snow/70">
          <span className={RAMP_TEXT}>{duration(months[peak])}</span> of music in {monthName(data.year, peak + 1)} alone.
        </Rise>
        <div className="mt-10 flex h-[min(32vh,260px)] items-end gap-[10px]">
          {months.map((ms, i) => (
            <div key={i} className="flex h-full flex-1 flex-col items-center justify-end gap-2.5">
              <motion.div
                initial={{ scaleY: 0, opacity: 0 }}
                animate={{ scaleY: 1, opacity: 1 }}
                transition={{ type: "spring", stiffness: 130, damping: 18, delay: 0.45 + i * 0.05 }}
                title={`${monthName(data.year, i + 1)}: ${duration(ms)}`}
                className={cn(
                  "w-full origin-bottom rounded-[10px]",
                  i === peak ? "bg-[linear-gradient(to_top,var(--ramp-1),var(--ramp-2),var(--ramp-3))] shadow-[0_0_34px_-6px_var(--ramp-2)]" : ms > 0 ? "bg-snow/25" : "bg-snow/[0.08]",
                )}
                style={{ height: ms > 0 ? `max(10px, ${(ms / max) * 100}%)` : "4px" }}
              />
              <span className={cn("text-[12.5px] font-semibold", i === peak ? "text-snow" : "text-snow/45")}>{monthName(data.year, i + 1, "short")}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** the most days in a row, and the biggest single day */
function Streak({ data }: { data: Rewind }) {
  const streak = data.streak!;
  return (
    <div className="grid size-full place-items-center text-center">
      <div className="flex flex-col items-center">
        <Eyebrow>Your longest run</Eyebrow>
        <div className="relative mt-4">
          <motion.span
            aria-hidden
            initial={{ opacity: 0, scale: 0.5 }}
            animate={{ opacity: 0.7, scale: [1, 1.1, 1] }}
            transition={{ opacity: { duration: 1 }, scale: { duration: 3.2, repeat: Infinity, ease: "easeInOut" } }}
            className="absolute inset-0 -z-[1] rounded-full bg-[radial-gradient(circle,var(--ramp-2),transparent_65%)] blur-2xl"
          />
          <Rise delay={0.1}>
            <Flame className="mx-auto size-14 text-[var(--ramp-2)]" strokeWidth={1.6} />
          </Rise>
        </div>
        <Rise delay={0.2} className={cn("mt-2 font-display text-[clamp(110px,16vw,240px)] font-bold leading-[0.86] tracking-[-0.06em]", RAMP_TEXT)}>
          <Count value={streak.days} delay={0.2} />
        </Rise>
        <Rise delay={0.45} className="font-display text-[clamp(28px,3.2vw,44px)] font-semibold tracking-[-0.03em]">
          days in a row with music
        </Rise>
        <Rise delay={0.8} className="mt-5 text-[17px] font-semibold text-snow/70">
          From {shortDay(streak.from)} to {shortDay(streak.to)}.
        </Rise>
        {data.bestDay && (
          <Rise delay={1.2} className="mt-8 rounded-full bg-snow/[0.07] px-5 py-2.5 text-[15px] font-semibold text-snow/85 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.1)]">
            Your biggest day: {dayName(data.bestDay.date)}, <span className={RAMP_TEXT}>{duration(data.bestDay.ms)}</span>
          </Rise>
        )}
      </div>
    </div>
  );
}

/** the song the year started with */
function FirstSong({ data }: { data: Rewind }) {
  const song = data.firstSong!;
  const at = new Date(song.at);
  const when = at.toLocaleDateString(undefined, { day: "numeric", month: "long" });
  const time = at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return (
    <div className="grid size-full place-items-center">
      <div className="flex items-center gap-[clamp(28px,5vw,72px)]">
        <Cover src={song.track?.artwork} delay={0.15} rotate={-4} className="size-[min(42vh,360px)] shrink-0 rounded-[30px]" />
        <div className="max-w-[560px]">
          <Eyebrow>Where it started</Eyebrow>
          <Rise delay={0.25} className="mt-3 font-display text-[clamp(30px,3.4vw,46px)] font-semibold leading-[1.05] tracking-[-0.035em] text-snow/80">
            The first song of {data.year}
          </Rise>
          <Rise delay={0.5} className="mt-5 line-clamp-2 font-display text-[clamp(40px,5vw,72px)] font-bold leading-[0.98] tracking-[-0.045em]">
            {song.title}
          </Rise>
          <Rise delay={0.62} className="mt-2 text-[19px] font-semibold text-snow/70">
            {song.artist}
          </Rise>
          <Rise delay={0.8} className="mt-5 text-[16px] font-semibold text-snow/60">
            On {when}, at {time}. You played it {plural(song.plays, "time")} that year.
          </Rise>
          <Rise delay={1} className="mt-7">
            <PlayButton label="Play it" onPlay={() => playSong(song)} />
          </Rise>
        </div>
      </div>
    </div>
  );
}

/** the last card: the picture to share, as it will look, with what to do next */
function ShareSlide({ data, onReplay }: { data: Rewind; onReplay: () => void }) {
  const card = useShareCard(data);
  const [sharing, setSharing] = useState(false);
  const [height, setHeight] = useState(560);
  useLayoutEffect(() => {
    const fit = () => setHeight(Math.max(320, Math.min(720, window.innerHeight - 250)));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  const playAll = async () => {
    const tracks = (await Promise.all(data.topSongs.map(playable))).filter((t): t is Track => !!t);
    if (tracks.length === 0) return toast("Couldn't find these songs on YouTube Music", { kind: "error" });
    const label = data.month ? `Highlights: ${monthName(data.year, data.month)}` : `Wrap: ${data.year}`;
    usePlayer.getState().playTracks(tracks, 0, { kind: "history", label, id: `highlights-${data.year}-${data.month}` });
  };

  return (
    <div className="grid size-full place-items-center">
      <div className="flex flex-col items-center">
        <motion.div
          initial={{ opacity: 0, y: 40, rotate: -3, scale: 0.92 }}
          animate={{ opacity: 1, y: 0, rotate: 0, scale: 1 }}
          transition={{ type: "spring", stiffness: 120, damping: 18 }}
          className="relative overflow-hidden rounded-[28px] bg-[#120b08] shadow-[0_50px_120px_-40px_rgb(0_0_0/0.95),0_0_0_1px_rgb(255_255_255/0.1)]"
          style={{ height, width: (height * 9) / 16 }}
        >
          {card.url ? (
            <img src={card.url} alt={`Your ${periodName(data.year, data.month)} picture`} className="size-full" draggable={false} data-share-card="" />
          ) : (
            <div className="grid size-full place-items-center">
              {card.error ? <span className="px-6 text-center text-[14px] font-semibold text-snow/60">{card.error}</span> : <LoaderCircle className="size-7 animate-spin text-snow/50" />}
            </div>
          )}
        </motion.div>
        <Rise delay={0.5} className="mt-7 flex flex-wrap justify-center gap-2.5">
          <button
            onClick={(e) => {
              e.stopPropagation();
              setSharing(true);
            }}
            disabled={!card.png}
            className="pressable inline-flex items-center gap-2 rounded-full bg-snow px-5 py-2.5 text-[14px] font-semibold text-black shadow-[0_10px_30px_-10px_rgb(255_255_255/0.5)] hover:bg-snow/90 disabled:opacity-60"
          >
            <Share2 className="size-4" />
            Share
          </button>
          <PlainButton onClick={() => void playAll()} icon={<Play className="size-4" fill="currentColor" strokeWidth={0} />}>
            Play your top songs
          </PlainButton>
          <PlainButton onClick={onReplay} icon={<RotateCcw className="size-4" />}>
            Watch again
          </PlainButton>
        </Rise>
      </div>
      <AnimatePresence>{sharing && card.png && card.url && <SharePanel data={data} png={card.png} url={card.url} onClose={() => setSharing(false)} />}</AnimatePresence>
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
  if (slide === "first") return data.firstSong?.track?.artwork;
  if (slide === "mood" || slide === "rhythm" || slide === "months" || slide === "streak") return undefined;
  return data.topSongs[0]?.track?.artwork;
}

/** what the story is called at the top and to screen readers */
const storyName = (year: number, month: number) => (month ? `Highlights · ${monthName(year, month)} ${year}` : `Wrap · ${year}`);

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
      // while the share panel is open, Esc closes it (it listens for that itself) and nothing else moves the story
      const panel = document.querySelector("[data-share-panel]");
      if (panel && e.key === "Escape") return;
      // Enter and Space press a focused button, as anywhere else; the app's shortcuts still don't hear them
      if ((e.key === "Enter" || e.key === " ") && e.target instanceof Element && e.target.closest("[data-rewind] button")) {
        e.stopImmediatePropagation();
        return;
      }
      if (panel) {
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
          {slide === "months" && <Months data={data} />}
          {slide === "song" && <SongOfTheMonth data={data} />}
          {slide === "songs" && <OnRepeat data={data} />}
          {slide === "artist" && <ArtistOfTheMonth data={data} />}
          {slide === "streak" && <Streak data={data} />}
          {slide === "rhythm" && <Rhythm data={data} />}
          {slide === "mood" && <Mood data={data} />}
          {slide === "new" && <NewToYou data={data} />}
          {slide === "first" && <FirstSong data={data} />}
          {slide === "share" && <ShareSlide data={data} onReplay={() => setIndex(0)} />}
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
            {storyName(data.year, data.month)}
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
            <button onClick={close} aria-label="Close highlights" title="Close (Esc)" className="pressable grid size-9 place-items-center rounded-full text-snow/80 hover:bg-snow/10 hover:text-snow">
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
          aria-label={storyName(open.year, open.month)}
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
                <div className="text-[15px] font-semibold text-snow/70">{open.month ? `Putting ${monthName(open.year, open.month)} together…` : `Wrapping up ${open.year}…`}</div>
              </div>
              <button
                onClick={() => useRewind.getState().close()}
                aria-label="Close highlights"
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
