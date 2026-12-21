import { motion } from "motion/react";
import { Play, Sparkles } from "lucide-react";
import type { HighlightSummary } from "@shared/types";
import { SectionTitle } from "@/components/common";
import { cn } from "@/lib/cn";
import { monthName, useRewind } from "./store";

// The way into your highlights on Your listening: a shelf of them, newest first. Each month is a small
// dark plate lit in the signature colours; a year's Wrap is a wider one with its covers fanned out.
// Opening one plays its story.

const SHOWN = 14;

/** where each plate's light sits, so a row of them doesn't look stamped out */
const LIGHTS = [
  "radial-gradient(90% 70% at 100% 0%, color-mix(in srgb, var(--ramp-2) 60%, transparent), transparent 70%), radial-gradient(80% 70% at 0% 100%, color-mix(in srgb, var(--ramp-1) 75%, transparent), transparent 72%)",
  "radial-gradient(90% 70% at 0% 0%, color-mix(in srgb, var(--ramp-3) 45%, transparent), transparent 70%), radial-gradient(90% 80% at 100% 100%, color-mix(in srgb, var(--ramp-1) 70%, transparent), transparent 72%)",
  "radial-gradient(100% 70% at 50% 110%, color-mix(in srgb, var(--ramp-2) 65%, transparent), transparent 70%), radial-gradient(60% 50% at 100% 0%, color-mix(in srgb, var(--ramp-3) 35%, transparent), transparent 72%)",
];

const WRAP_LIGHT =
  "radial-gradient(70% 90% at 0% 100%, color-mix(in srgb, var(--ramp-1) 85%, transparent), transparent 70%), radial-gradient(70% 80% at 100% 0%, color-mix(in srgb, var(--ramp-3) 55%, transparent), transparent 72%), radial-gradient(60% 60% at 60% 60%, color-mix(in srgb, var(--ramp-2) 45%, transparent), transparent 75%)";

const PLATE =
  "group relative isolate flex h-[208px] shrink-0 snap-start flex-col justify-start overflow-hidden rounded-[24px] bg-[#0d0806] p-4 text-left text-snow shadow-[0_18px_40px_-22px_rgb(0_0_0/0.8),0_0_0_1px_rgb(255_255_255/0.08)] outline-none focus-visible:shadow-[0_0_0_2px_rgb(var(--accent-rgb))]";

function Minutes({ ms }: { ms: number }) {
  return (
    <div className="absolute inset-x-4 bottom-4">
      <div className="bg-[linear-gradient(100deg,var(--ramp-1),var(--ramp-2)_55%,var(--ramp-3))] bg-clip-text font-display text-[30px] font-bold leading-none tracking-[-0.04em] tabular-nums text-transparent">
        {Math.round(ms / 60_000).toLocaleString()}
      </div>
      <div className="mt-1 text-[11.5px] font-semibold text-snow/60">minutes</div>
    </div>
  );
}

function PlayChip() {
  return (
    <span className="absolute bottom-4 right-4 grid size-9 translate-y-2 place-items-center rounded-full bg-snow text-black opacity-0 shadow-[0_8px_20px_-6px_rgb(0_0_0/0.6)] transition-[opacity,transform] duration-300 ease-out group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100">
      <Play className="ml-0.5 size-4" fill="currentColor" strokeWidth={0} />
    </span>
  );
}

function Plate({ highlight, index }: { highlight: HighlightSummary; index: number }) {
  const wrap = highlight.month === 0;
  const name = wrap ? `Your ${highlight.year} Wrap` : `Your highlights for ${monthName(highlight.year, highlight.month)} ${highlight.year}`;
  return (
    <motion.button
      initial={{ opacity: 0, y: 14, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: "spring", stiffness: 260, damping: 26, delay: Math.min(index, 8) * 0.05 }}
      whileHover={{ y: -4 }}
      whileTap={{ scale: 0.97 }}
      onClick={() => useRewind.getState().show(highlight.period)}
      aria-label={`Watch ${name}`}
      data-highlight={highlight.period}
      className={cn(PLATE, wrap ? "w-[296px]" : "w-[164px]")}
    >
      <span aria-hidden className="absolute inset-0 -z-[1] transition-opacity duration-500 group-hover:opacity-100" style={{ backgroundImage: wrap ? WRAP_LIGHT : LIGHTS[index % LIGHTS.length], opacity: 0.85 }} />
      <span aria-hidden className="grain absolute inset-0 -z-[1]" style={{ opacity: 0.3 }} />
      {wrap ? (
        <>
          {/* the year's top covers, fanned out behind */}
          <span aria-hidden className="absolute -right-3 top-6 -z-[1] flex">
            {highlight.artwork.slice(0, 3).map((src, i) => (
              <span
                key={src}
                className="-ml-9 block size-[92px] overflow-hidden rounded-[16px] shadow-[0_14px_30px_-12px_rgb(0_0_0/0.85),0_0_0_1px_rgb(255_255_255/0.1)] transition-transform duration-500 ease-out group-hover:-translate-y-1.5"
                style={{ transform: `rotate(${(i - 1) * 8}deg) translateY(${i === 1 ? -8 : 4}px)`, transitionDelay: `${i * 40}ms` }}
              >
                <img src={src} alt="" className="size-full object-cover" draggable={false} />
              </span>
            ))}
          </span>
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-[0.22em] text-snow/70">Wrap</span>
            {!highlight.final && <span className="rounded-full bg-snow/15 px-2 py-0.5 text-[10.5px] font-bold text-snow/85 backdrop-blur-sm">Counting today</span>}
          </div>
          <div className="mt-2 font-display text-[52px] font-bold leading-[0.9] tracking-[-0.06em]">{highlight.year}</div>
        </>
      ) : (
        <>
          {/* the month's number, big and faint behind */}
          <span
            aria-hidden
            className="absolute -bottom-6 -right-2 -z-[1] font-display text-[132px] font-bold leading-none tracking-[-0.08em] text-transparent [-webkit-text-stroke:1px_rgb(255_255_255/0.14)] transition-transform duration-500 ease-out group-hover:-translate-y-1.5"
          >
            {String(highlight.month).padStart(2, "0")}
          </span>
          <span className="text-[11px] font-bold tabular-nums tracking-[0.18em] text-snow/55">{highlight.year}</span>
          <div className="mt-2 font-display text-[27px] font-bold leading-[0.95] tracking-[-0.045em]">{monthName(highlight.year, highlight.month)}</div>
        </>
      )}
      {!highlight.seen && <span aria-label="New" className="absolute right-4 top-4 size-2.5 rounded-full bg-accent shadow-[0_0_12px_rgb(var(--accent-rgb))]" />}
      <Minutes ms={highlight.ms} />
      <PlayChip />
    </motion.button>
  );
}

/** the highlights shelf; shows nothing until there's one to tell */
export function RewindShelf({ className }: { className?: string }) {
  const list = useRewind((s) => s.list);
  if (list.length === 0) return null;
  return (
    <section className={cn(className)}>
      <SectionTitle
        action={
          <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink-3">
            <Sparkles className="size-3.5" /> Every month on the 1st, and your Wrap on 31 December
          </span>
        }
      >
        Highlights
      </SectionTitle>
      {/* padded so the plates' shadows aren't cut off at the row's edges */}
      <div className="-mx-6 -mb-6 -mt-1 flex snap-x scroll-px-6 gap-3 overflow-x-auto px-6 pb-10 pt-2 [scrollbar-width:thin]">
        {list.slice(0, SHOWN).map((h, i) => (
          <Plate key={h.period} highlight={h} index={i} />
        ))}
      </div>
    </section>
  );
}
