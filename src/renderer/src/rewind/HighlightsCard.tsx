import { AnimatePresence, motion } from "motion/react";
import { Play, X } from "lucide-react";
import type { HighlightSummary } from "@shared/types";
import { cn } from "@/lib/cn";
import { monthName, useRewind } from "./store";

// On Home when highlights are ready and haven't been opened: the newest of them (a Wrap first) as a dark
// card lit by its covers, with a way in and a way to put it away.

const OUT = [0.16, 1, 0.3, 1] as const;

function newest(list: HighlightSummary[]): HighlightSummary | null {
  const unseen = list.filter((h) => !h.seen);
  return unseen.find((h) => h.month === 0) ?? unseen[0] ?? null;
}

function Card({ highlight }: { highlight: HighlightSummary }) {
  const wrap = highlight.month === 0;
  const name = wrap ? String(highlight.year) : monthName(highlight.year, highlight.month);
  const minutes = Math.round(highlight.ms / 60_000).toLocaleString();
  const covers = highlight.artwork.slice(0, 5);
  const open = () => useRewind.getState().show(highlight.period);
  return (
    <motion.section
      key={highlight.period}
      initial={{ opacity: 0, y: 18, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -10, scale: 0.97, transition: { duration: 0.35, ease: "easeIn" } }}
      transition={{ duration: 0.8, ease: OUT }}
      aria-label={wrap ? `Your ${name} Wrap is ready` : `Your ${name} highlights are ready`}
      data-highlights-card={highlight.period}
      className="group relative isolate mt-7 flex min-h-[184px] cursor-pointer items-center overflow-hidden rounded-[28px] bg-[#0d0806] p-8 text-snow shadow-[0_30px_70px_-34px_rgb(0_0_0/0.9),0_0_0_1px_rgb(255_255_255/0.08)]"
      onClick={open}
    >
      <span
        aria-hidden
        className="absolute inset-0 -z-[1] opacity-90 transition-opacity duration-700 group-hover:opacity-100"
        style={{
          backgroundImage:
            "radial-gradient(60% 120% at 0% 100%, color-mix(in srgb, var(--ramp-1) 80%, transparent), transparent 70%), radial-gradient(50% 90% at 70% 0%, color-mix(in srgb, var(--ramp-2) 50%, transparent), transparent 72%), radial-gradient(40% 80% at 100% 100%, color-mix(in srgb, var(--ramp-3) 40%, transparent), transparent 75%)",
        }}
      />
      <span aria-hidden className="grain absolute inset-0 -z-[1]" style={{ opacity: 0.3 }} />

      <div className="relative z-[1] min-w-0 max-w-[520px]">
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, delay: 0.15, ease: OUT }}
          className="flex items-center gap-2 text-[11.5px] font-bold uppercase tracking-[0.24em] text-snow/70"
        >
          <span className="size-2 rounded-full bg-accent shadow-[0_0_12px_rgb(var(--accent-rgb))]" />
          {wrap ? (highlight.final ? "Your Wrap is here" : "Your Wrap is here · counting today") : "New highlights"}
        </motion.div>
        <motion.h2
          initial={{ opacity: 0, y: 14, filter: "blur(8px)" }}
          animate={{ opacity: 1, y: 0, filter: "blur(0px)", transitionEnd: { filter: "none" } }}
          transition={{ duration: 0.8, delay: 0.22, ease: OUT }}
          className="mt-2.5 font-display text-[36px] font-bold leading-[1] tracking-[-0.045em]"
        >
          {wrap ? (
            <>
              Your <span className="bg-[linear-gradient(100deg,var(--ramp-1),var(--ramp-2)_55%,var(--ramp-3))] bg-clip-text text-transparent">{name}</span>, wrapped up
            </>
          ) : (
            <>
              Your <span className="bg-[linear-gradient(100deg,var(--ramp-1),var(--ramp-2)_55%,var(--ramp-3))] bg-clip-text text-transparent">{name}</span>, told in a story
            </>
          )}
        </motion.h2>
        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.8, delay: 0.35 }}
          className="mt-2 text-[14.5px] font-semibold text-snow/70"
        >
          {minutes} minutes of music{wrap ? " this year" : ""}. Your top songs, your artist, your hours, and a picture to share.
        </motion.p>
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, delay: 0.45, ease: OUT }} className="mt-5 flex items-center gap-2.5">
          <button
            onClick={(e) => {
              e.stopPropagation();
              open();
            }}
            className="pressable inline-flex h-10 items-center gap-2 rounded-full bg-snow px-5 text-[14px] font-semibold text-black shadow-[0_10px_30px_-12px_rgb(255_255_255/0.55)] hover:bg-snow/90"
          >
            <Play className="size-4" fill="currentColor" strokeWidth={0} /> Watch
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              useRewind.getState().putAway(highlight.period);
            }}
            aria-label="Put away"
            title="Put away (it stays in Your listening)"
            className="pressable grid size-10 place-items-center rounded-full bg-snow/[0.08] text-snow/80 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.12)] hover:bg-snow/[0.14] hover:text-snow"
          >
            <X className="size-4" />
          </button>
        </motion.div>
      </div>

      {/* the covers, fanned out and drifting */}
      <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 hidden w-[46%] md:block">
        {covers.map((src, i) => {
          const spots = [
            "right-[30%] top-[18%] size-[118px] rotate-[-7deg]",
            "right-[8%] top-[10%] size-[136px] rotate-[6deg]",
            "right-[48%] top-[44%] size-[92px] rotate-[5deg]",
            "right-[20%] top-[54%] size-[104px] rotate-[-4deg]",
            "right-[62%] top-[12%] size-[76px] rotate-[9deg]",
          ];
          return (
            <motion.div
              key={src}
              initial={{ opacity: 0, scale: 0.7, y: 30 }}
              animate={{ opacity: i > 2 ? 0.75 : 1, scale: 1, y: 0 }}
              transition={{ type: "spring", stiffness: 150, damping: 18, delay: 0.25 + i * 0.08 }}
              className={cn("absolute", spots[i])}
            >
              <div className="size-full animate-float" style={{ animationDelay: `${-i * 1.1}s`, animationDuration: `${6 + i}s` }}>
                <img src={src} alt="" draggable={false} className="size-full rounded-[20px] object-cover shadow-[0_24px_50px_-18px_rgb(0_0_0/0.9),0_0_0_1px_rgb(255_255_255/0.1)]" />
              </div>
            </motion.div>
          );
        })}
      </div>
    </motion.section>
  );
}

/** the card on Home, or nothing when every highlight has been seen */
export function HighlightsCard() {
  const highlight = useRewind((s) => newest(s.list));
  return <AnimatePresence mode="wait">{highlight && <Card key={highlight.period} highlight={highlight} />}</AnimatePresence>;
}
