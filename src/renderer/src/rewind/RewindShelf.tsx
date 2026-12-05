import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { Play, Sparkles } from "lucide-react";
import type { RewindMonth } from "@shared/types";
import { SectionTitle } from "@/components/common";
import { cn } from "@/lib/cn";
import { isThisMonth, monthName, useRewind } from "./store";

// The way into Rewind on Your listening: a shelf of months, newest first, each a small dark plate
// lit in the signature colours. Opening one plays that month's story.

const SHOWN = 12;

/** where each plate's light sits, so a row of them doesn't look stamped out */
const LIGHTS = [
  "radial-gradient(90% 70% at 100% 0%, color-mix(in srgb, var(--ramp-2) 60%, transparent), transparent 70%), radial-gradient(80% 70% at 0% 100%, color-mix(in srgb, var(--ramp-1) 75%, transparent), transparent 72%)",
  "radial-gradient(90% 70% at 0% 0%, color-mix(in srgb, var(--ramp-3) 45%, transparent), transparent 70%), radial-gradient(90% 80% at 100% 100%, color-mix(in srgb, var(--ramp-1) 70%, transparent), transparent 72%)",
  "radial-gradient(100% 70% at 50% 110%, color-mix(in srgb, var(--ramp-2) 65%, transparent), transparent 70%), radial-gradient(60% 50% at 100% 0%, color-mix(in srgb, var(--ramp-3) 35%, transparent), transparent 72%)",
];

function MonthPlate({ month, index }: { month: RewindMonth; index: number }) {
  const current = isThisMonth(month.year, month.month);
  const minutes = Math.round(month.ms / 60_000);
  return (
    <motion.button
      initial={{ opacity: 0, y: 14, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: "spring", stiffness: 260, damping: 26, delay: Math.min(index, 8) * 0.05 }}
      whileHover={{ y: -4 }}
      whileTap={{ scale: 0.97 }}
      onClick={() => useRewind.getState().show(month.year, month.month)}
      aria-label={`Watch your Rewind for ${monthName(month.year, month.month)} ${month.year}`}
      data-rewind-month={`${month.year}-${month.month}`}
      className="group relative isolate flex h-[208px] w-[164px] shrink-0 snap-start flex-col justify-start overflow-hidden rounded-[24px] bg-[#0d0806] p-4 text-left text-snow shadow-[0_18px_40px_-22px_rgb(0_0_0/0.8),0_0_0_1px_rgb(255_255_255/0.08)] outline-none focus-visible:shadow-[0_0_0_2px_rgb(var(--accent-rgb))]"
    >
      <span aria-hidden className="absolute inset-0 -z-[1] transition-opacity duration-500 group-hover:opacity-100" style={{ backgroundImage: LIGHTS[index % LIGHTS.length], opacity: 0.85 }} />
      <span aria-hidden className="grain absolute inset-0 -z-[1]" style={{ opacity: 0.3 }} />
      {/* the month's number, big and faint behind */}
      <span
        aria-hidden
        className="absolute -bottom-6 -right-2 -z-[1] font-display text-[132px] font-bold leading-none tracking-[-0.08em] text-transparent [-webkit-text-stroke:1px_rgb(255_255_255/0.14)] transition-transform duration-500 ease-out group-hover:-translate-y-1.5"
      >
        {String(month.month).padStart(2, "0")}
      </span>
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-bold tabular-nums tracking-[0.18em] text-snow/55">{month.year}</span>
        {current && <span className="rounded-full bg-snow/15 px-2 py-0.5 text-[10.5px] font-bold text-snow/85 backdrop-blur-sm">So far</span>}
      </div>
      <div className="mt-2 font-display text-[27px] font-bold leading-[0.95] tracking-[-0.045em]">{monthName(month.year, month.month)}</div>
      <div className="absolute inset-x-4 bottom-4">
        <div className="bg-[linear-gradient(100deg,var(--ramp-1),var(--ramp-2)_55%,var(--ramp-3))] bg-clip-text font-display text-[30px] font-bold leading-none tracking-[-0.04em] tabular-nums text-transparent">
          {minutes.toLocaleString()}
        </div>
        <div className="mt-1 text-[11.5px] font-semibold text-snow/60">minutes</div>
      </div>
      <span className="absolute bottom-4 right-4 grid size-9 translate-y-2 place-items-center rounded-full bg-snow text-black opacity-0 shadow-[0_8px_20px_-6px_rgb(0_0_0/0.6)] transition-[opacity,transform] duration-300 ease-out group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100">
        <Play className="ml-0.5 size-4" fill="currentColor" strokeWidth={0} />
      </span>
    </motion.button>
  );
}

/** the Rewind shelf; shows nothing until there's a month to tell */
export function RewindShelf({ className }: { className?: string }) {
  const [months, setMonths] = useState<RewindMonth[] | null>(null);
  useEffect(() => {
    let live = true;
    window.encore.history.rewindMonths().then(
      (m) => live && setMonths(m.slice(0, SHOWN)),
      () => live && setMonths([]),
    );
    return () => {
      live = false;
    };
  }, []);
  if (!months || months.length === 0) return null;
  return (
    <section className={cn(className)}>
      <SectionTitle
        action={
          <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink-3">
            <Sparkles className="size-3.5" /> Your month as a story, with a poster to keep
          </span>
        }
      >
        Rewind
      </SectionTitle>
      {/* padded so the plates' shadows aren't cut off at the row's edges */}
      <div className="-mx-6 -mb-6 -mt-1 flex snap-x scroll-px-6 gap-3 overflow-x-auto px-6 pb-10 pt-2 [scrollbar-width:thin]">
        {months.map((m, i) => (
          <MonthPlate key={`${m.year}-${m.month}`} month={m} index={i} />
        ))}
      </div>
    </section>
  );
}
