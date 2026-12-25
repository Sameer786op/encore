import { useId, useLayoutEffect, useRef, useState } from "react";
import { Artwork } from "@/components/Artwork";
import { CountUp } from "@/components/common";
import type { MonthMinutes, OnRepeat, Week } from "@/lib/listeningStats";
import { navigate } from "@/nav/store";
import { usePlayer } from "@/player/store";
import { artistNames, plural } from "@/lib/format";
import { cn } from "@/lib/cn";
import { TileHead, Tile } from "./Tile";

// The small numbers on Home, all from your own plays: minutes this month, the
// song on repeat, and the last seven days.

const percent = (change: number) => `${Math.round(Math.abs(change) * 100)}%`;

function versus(minutes: number, change: number | null): string {
  if (change === null) return "This month so far";
  if (minutes === 0) return "Nothing yet this month";
  if (Math.abs(change) < 0.005) return "Same as last month";
  return `${change > 0 ? "Up" : "Down"} ${percent(change)} on last month`;
}

export function MinutesStat({ month, index = 0 }: { month: MonthMinutes; index?: number }) {
  const thousands = month.minutes >= 10_000;
  return (
    <Tile index={index} label="Minutes you listened this month" className="flex h-full flex-col p-4">
      <TileHead title="Minutes this month" />
      <button onClick={() => navigate({ name: "listening" })} aria-label="Open Your listening" className="absolute inset-0 cursor-pointer" />
      <div className="mt-auto font-display text-[clamp(34px,3.4vw,50px)] font-semibold leading-none tracking-[-0.055em] tabular-nums">
        <CountUp value={thousands ? month.minutes / 1000 : month.minutes} format={(n) => (thousands ? `${n.toFixed(1)}k` : Math.round(n).toLocaleString())} />
      </div>
      <div className="mt-2 text-[12px] font-medium leading-[1.3] text-ink-2">{versus(month.minutes, month.change)}</div>
    </Tile>
  );
}

/** a bar per day for the last 30 days, as tall as that day's plays, lit along the signature gradient */
function DayBarcode({ days }: { days: number[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const height = 28;
  const most = Math.max(1, ...days);
  const gap = 2;
  const bar = Math.max(2, (width - gap * (days.length - 1)) / days.length);
  return (
    <div ref={box} className="h-[28px]">
      {width > 0 && (
        <svg width={width} height={height} aria-hidden className="block">
          <defs>
            <linearGradient id={`${id}g`} gradientUnits="userSpaceOnUse" x1="0" x2={width} y1="0" y2="0">
              <stop offset="0" stopColor="var(--ramp-1)" />
              <stop offset="0.5" stopColor="var(--ramp-2)" />
              <stop offset="1" stopColor="var(--ramp-3)" />
            </linearGradient>
            <clipPath id={`${id}c`}>
              {days.map((n, i) => {
                const h = n > 0 ? Math.max(6, (n / most) * height) : 0;
                return <rect key={i} x={i * (bar + gap)} y={height - h} width={bar} height={h} rx={1} />;
              })}
            </clipPath>
          </defs>
          {days.map((n, i) => (n === 0 ? <rect key={i} x={i * (bar + gap)} y={height - 4} width={bar} height={4} rx={1} className="fill-white/[0.12]" /> : null))}
          <rect width={width} height={height} fill={`url(#${id}g)`} clipPath={`url(#${id}c)`} />
        </svg>
      )}
    </div>
  );
}

export function OnRepeatMeter({ repeat, index = 0 }: { repeat: OnRepeat; index?: number }) {
  const { track } = repeat;
  const change = repeat.previous > 0 ? (repeat.plays - repeat.previous) / repeat.previous : null;
  const play = () => usePlayer.getState().playTracks([track], 0, { kind: "home", label: "On repeat", id: "feed:on-repeat" });
  return (
    <Tile index={index} label="On repeat" className="flex h-full">
      <button onClick={play} aria-label={`Play ${track.title}`} className="group/song relative aspect-square h-full shrink-0 overflow-hidden">
        <Artwork src={track.artwork} className="size-full transition-transform duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] group-hover/song:scale-105" />
      </button>
      <div className="flex min-w-0 flex-1 flex-col p-4">
        <TileHead title="On repeat" />
        <b title={track.title} className="mt-1 shrink-0 truncate pb-[0.1em] font-display text-[17px] font-bold leading-[1.2] tracking-[-0.025em]">{track.title}</b>
        <small className="block shrink-0 truncate text-[12.5px] font-medium text-ink-2">{artistNames(track.artists)}</small>
        <div className="mt-auto">
          <DayBarcode days={repeat.days} />
          <div className="mt-2 truncate text-[12px] font-medium text-ink-2" title={`${Math.round((repeat.finished / repeat.plays) * 100)}% of these plays went to the end of the song${change === null ? "" : `. ${change >= 0 ? "Up" : "Down"} ${percent(change)} on the same days of last month`}`}>
            {plural(repeat.plays, "play")} this month
          </div>
        </div>
      </div>
    </Tile>
  );
}

function hoursAndMinutes(ms: number): { h: number; m: number } {
  const minutes = Math.round(ms / 60_000);
  return { h: Math.floor(minutes / 60), m: minutes % 60 };
}

/** the last seven days as columns: daytime in silver, the night's listening darker on top */
export function WeekColumns({ week, index = 0 }: { week: Week; index?: number }) {
  const most = Math.max(1, ...week.days.map((d) => d.dayMs + d.nightMs));
  const total = hoursAndMinutes(week.totalMs);
  const weekday = (date: Date, style: "narrow" | "long") => date.toLocaleDateString(undefined, { weekday: style });
  const today = week.days[6].date.getTime();
  return (
    <Tile index={index} label="Your last 7 days" className="flex h-full gap-5 p-4">
      <div className="flex shrink-0 flex-col">
        <TileHead title="Last 7 days" />
        <div className="mt-auto font-display text-[34px] font-semibold leading-none tracking-[-0.05em] tabular-nums">
          {total.h > 0 && (
            <>
              {total.h}
              <small className="ml-px text-[15px] font-medium tracking-normal text-ink-2">h</small>{" "}
            </>
          )}
          {total.m}
          <small className="ml-px text-[15px] font-medium tracking-normal text-ink-2">m</small>
        </div>
        <div className="mt-2 flex gap-3 text-[12px] font-medium text-ink-2">
          <span className="flex items-center gap-1.5">
            <i className="size-2 rounded-full bg-[var(--ramp-1)]" /> Day
          </span>
          <span className="flex items-center gap-1.5">
            <i className="size-2 rounded-full bg-[var(--ramp-3)]" /> Night
          </span>
        </div>
      </div>
      <div className="flex min-w-0 flex-1 gap-2" role="img" aria-label={week.days.map((d) => `${weekday(d.date, "long")}: ${Math.round((d.dayMs + d.nightMs) / 60_000)} minutes`).join(", ")}>
        {week.days.map((d) => {
          const { h, m } = hoursAndMinutes(d.dayMs + d.nightMs);
          const share = (ms: number) => `${(ms / most) * 100}%`;
          return (
            <div key={d.date.getTime()} className="flex min-w-0 flex-1 flex-col items-center gap-2" title={`${weekday(d.date, "long")}: ${h ? `${h} h ` : ""}${m} min`}>
              <div className="flex w-full max-w-[22px] flex-1 flex-col justify-end gap-[2px] overflow-hidden rounded-[7px] bg-white/[0.07]">
                {d.nightMs > 0 && <i className="w-full bg-[var(--ramp-3)]" style={{ height: share(d.nightMs) }} />}
                {d.dayMs > 0 && <i className="w-full bg-[linear-gradient(180deg,var(--ramp-1),var(--ramp-2))]" style={{ height: share(d.dayMs) }} />}
              </div>
              <span className={cn("text-[11.5px] font-semibold", d.date.getTime() === today ? "text-ink" : "text-ink-3")}>{weekday(d.date, "narrow")}</span>
            </div>
          );
        })}
      </div>
    </Tile>
  );
}
