import { AnimatePresence, motion } from "motion/react";
import { ORBIT_SECONDS, type OrbitSpeed, type SpaceMode, type SpaceSettings } from "@/player/spatial";
import { cn } from "@/lib/cn";

// Spatial Audio and 8D in the Speed & sound panel, and the little picture of each: a ring round you,
// with the two speakers in front for Spatial Audio, a dot going round it at 8D's own speed, or both.

export const SPACE_OPTIONS: { value: SpaceMode; name: string }[] = [
  { value: "off", name: "Off" },
  { value: "spatial", name: "Spatial" },
  { value: "8d", name: "8D" },
  { value: "both", name: "Both" },
];

/** 8D turns, alone or with Spatial Audio, so its speed is a choice */
export const turns = (mode: SpaceMode) => mode === "8d" || mode === "both";

export const SPEED_OPTIONS: { value: OrbitSpeed; name: string }[] = [
  { value: "slow", name: "Slow" },
  { value: "medium", name: "Medium" },
  { value: "fast", name: "Fast" },
];

/** "Off", "Spatial Audio", "8D, medium" or "8D + Spatial, medium" */
export function spaceLabel(space: SpaceSettings): string {
  if (space.mode === "spatial") return "Spatial Audio";
  if (space.mode === "8d") return `8D, ${space.speed}`;
  if (space.mode === "both") return `8D + Spatial, ${space.speed}`;
  return "Off";
}

/** what each choice does, for under the choices */
export function spaceNote(space: SpaceSettings): string {
  if (space.mode === "spatial") return "As if from a pair of speakers in a room, instead of inside your head. Best with headphones.";
  if (space.mode === "8d") return `The voice and lead go round your head, once every ${ORBIT_SECONDS[space.speed]} seconds. Best with headphones.`;
  if (space.mode === "both") return `The voice and lead go round your head once every ${ORBIT_SECONDS[space.speed]} seconds, in a room of speakers. Best with headphones.`;
  return "For headphones: songs as if from speakers in a room, going round your head, or both. Each plays as loud as the song itself.";
}

/** a ring round you: empty when off, two speakers in front for Spatial Audio, a dot circling for 8D, and both for both */
export function SpaceGlyph({ mode, speed, className }: { mode: SpaceMode; speed: OrbitSpeed; className?: string }) {
  return (
    <span aria-hidden className={cn("relative inline-block size-[18px] shrink-0", className)}>
      <svg viewBox="0 0 18 18" className="absolute inset-0 size-full" fill="none" stroke="currentColor">
        <circle cx="9" cy="9" r="7" strokeWidth="1.4" strokeDasharray={mode === "off" ? "2 2.4" : undefined} opacity={mode === "off" ? 0.7 : 0.45} />
        <circle cx="9" cy="9" r="2.1" fill="currentColor" stroke="none" />
        {(mode === "spatial" || mode === "both") && (
          <>
            <circle cx="5.5" cy="2.95" r="1.6" fill="currentColor" stroke="none" />
            <circle cx="12.5" cy="2.95" r="1.6" fill="currentColor" stroke="none" />
          </>
        )}
      </svg>
      {turns(mode) && (
        // the dot turns as the sound does: one round per turn, clockwise from straight ahead
        <span className="absolute inset-0 animate-spin motion-reduce:animate-none" style={{ animationDuration: `${ORBIT_SECONDS[speed]}s` }}>
          <span className="absolute left-1/2 top-[0.5px] size-[4px] -translate-x-1/2 rounded-full bg-current" />
        </span>
      )}
    </span>
  );
}

/** the Spatial sound choice and 8D's speed, as the Speed & sound panel shows them */
export function SpaceControl({ space, onChange }: { space: SpaceSettings; onChange: (space: SpaceSettings) => void }) {
  return (
    <div className="space-y-2 border-t border-white/[0.08] pt-3">
      <div className="flex items-baseline justify-between text-[12.5px]">
        <span className="font-medium text-ink">Spatial sound</span>
        <span className="text-ink-2">{spaceLabel(space)}</span>
      </div>
      <div role="radiogroup" aria-label="Spatial sound" className="grid grid-cols-4 gap-1.5">
        {SPACE_OPTIONS.map((o) => {
          const on = space.mode === o.value;
          return (
            <button
              key={o.value}
              role="radio"
              aria-checked={on}
              onClick={() => onChange({ ...space, mode: o.value })}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-[12px] px-2 py-2 text-[12.5px] font-semibold transition-colors duration-200",
                on ? "bg-accent text-on-accent" : "bg-white/[0.06] text-ink hover:bg-white/[0.1]",
              )}
            >
              <SpaceGlyph mode={o.value} speed={space.speed} className="size-4" />
              {o.name}
            </button>
          );
        })}
      </div>
      <AnimatePresence initial={false}>
        {turns(space.mode) && (
          <motion.div
            key="speed"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4, transition: { duration: 0.12 } }}
            transition={{ type: "spring", stiffness: 520, damping: 38 }}
            role="radiogroup"
            aria-label="8D speed"
            className="flex rounded-full bg-white/[0.06] p-[3px]"
          >
            {SPEED_OPTIONS.map((o) => {
              const on = space.speed === o.value;
              return (
                <button
                  key={o.value}
                  role="radio"
                  aria-checked={on}
                  onClick={() => onChange({ ...space, speed: o.value })}
                  title={`One turn every ${ORBIT_SECONDS[o.value]} seconds`}
                  className={cn("relative flex-1 rounded-full py-1 text-[12px] font-semibold transition-colors", on ? "text-ink" : "text-ink-2 hover:text-ink")}
                >
                  {on && <motion.span layoutId="space-speed" transition={{ type: "spring", stiffness: 520, damping: 40 }} className="absolute inset-0 rounded-full bg-white/[0.12]" />}
                  <span className="relative">{o.name}</span>
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
      <div className="text-[11.5px] leading-snug text-ink-3">{spaceNote(space)}</div>
    </div>
  );
}
