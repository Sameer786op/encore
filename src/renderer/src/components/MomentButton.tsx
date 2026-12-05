import type { MouseEvent } from "react";
import { motion } from "motion/react";
import { Sparkles, X } from "lucide-react";
import type { Track } from "@shared/types";
import { useLibrary } from "@/library/store";
import { momentEntries } from "@/moments/menu";
import { useMoments } from "@/moments/store";
import { cn } from "@/lib/cn";
import { formatTime } from "@/lib/format";
import { openMenu } from "@/ui/menu";
import { useHints } from "@/ui/shortcuts";
import { SPRING } from "./common";

// Song Moments: the sparkle next to the song that's playing marks its best part (press where it starts,
// press again where it ends), and once it has one, opens a menu to jump to it, mark it again or remove it.

/** the moment button's state and what pressing it does, shared by the player bar and the full-screen player */
export function useMomentControl(track: Track) {
  const moment = useLibrary((s) => s.momentsById.get(track.id));
  const marking = useMoments((s) => (s.marking?.track.id === track.id ? s.marking : null));
  const hint = useHints();
  const state: "marking" | "saved" | "none" = marking ? "marking" : moment ? "saved" : "none";
  const label = marking ? "End the moment here" : moment ? "Song moment" : "Mark the best part of this song";
  const title = hint("moment", marking ? `Press where the moment ends (it started at ${formatTime(marking.start)})` : moment ? `Moment: ${formatTime(moment.start)} to ${formatTime(moment.end)}` : "Mark the best part: press where it starts, then where it ends");

  const onClick = (e: MouseEvent) => {
    e.stopPropagation();
    if (marking || !moment) return useMoments.getState().toggleMark();
    openMenu(e, [
      ...momentEntries(track, moment).slice(0, 1),
      { label: "Mark it again from here", icon: Sparkles, onSelect: () => useMoments.getState().toggleMark() },
      ...momentEntries(track, moment).slice(1),
    ]);
  };
  const onContextMenu = (e: MouseEvent) => {
    if (marking) openMenu(e, [{ label: "Stop marking", icon: X, onSelect: () => useMoments.getState().cancelMark() }]);
    else if (moment) onClick(e);
  };
  return { state, moment, marking, label, title, onClick, onContextMenu };
}

/** a ring that draws itself around the sparkle while a moment is being marked */
export function MarkingRing({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("pointer-events-none absolute inset-0 rounded-full", className)}>
      <span className="absolute inset-0 animate-ping rounded-full bg-accent/25 [animation-duration:1.6s]" />
      <span className="absolute inset-0 rounded-full shadow-[inset_0_0_0_1.5px_rgb(var(--accent-rgb)/0.9)]" />
    </span>
  );
}

export function MomentButton({ track, className, size = "size-[15px]" }: { track: Track; className?: string; size?: string }) {
  const { state, label, title, onClick, onContextMenu } = useMomentControl(track);
  return (
    <motion.button
      whileTap={{ scale: 0.8 }}
      transition={SPRING}
      onClick={onClick}
      onContextMenu={onContextMenu}
      onDoubleClick={(e) => e.stopPropagation()}
      aria-label={label}
      aria-pressed={state === "marking"}
      title={title}
      className={cn(
        "relative grid place-items-center rounded-full p-1.5 transition-colors duration-200",
        state === "none" ? "text-ink-3 hover:text-ink" : "text-accent-ink",
        className,
      )}
    >
      {state === "marking" && <MarkingRing />}
      <motion.span key={state} initial={{ scale: 0.4, rotate: -30 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 600, damping: 16 }}>
        <Sparkles className={size} fill={state === "saved" ? "currentColor" : "none"} strokeWidth={state === "saved" ? 1.6 : 2} />
      </motion.span>
    </motion.button>
  );
}
