import { useState } from "react";
import { motion } from "motion/react";
import { LoaderCircle, Play } from "lucide-react";
import { isMoodId, moodById, MOODS, type Mood } from "@shared/moods";
import { MoodShard, useMoodMix } from "@/components/MoodPicker";
import { cn } from "@/lib/cn";
import { Glow, Label, Tile } from "./Tile";

// "Match your mood": the shard in the mood's colours; the dots switch mood,
// and Start mix makes a mix of your songs that suit it.

const KEY = "home.mood";

function savedMood(): Mood {
  try {
    const id = localStorage.getItem(KEY);
    if (isMoodId(id)) return moodById(id);
  } catch {
    // no saved mood: start with the first
  }
  return MOODS[0];
}

export function MoodTile({ index = 0 }: { index?: number }) {
  const [mood, setMood] = useState(savedMood);
  const { start, building } = useMoodMix();
  const [, mid, deep] = mood.colors;

  const pick = (next: Mood) => {
    setMood(next);
    try {
      localStorage.setItem(KEY, next.id);
    } catch {
      // remembered until the app restarts
    }
  };

  return (
    <Tile index={index} label="Match your mood" className="h-full">
      <Glow style={{ background: `radial-gradient(58% 95% at 82% 50%, ${mid}cc, ${deep}66 48%, transparent 78%)` }} />
      <div aria-hidden className="pointer-events-none absolute right-[3%] top-1/2 aspect-square h-[70%] -translate-y-1/2">
        <MoodShard mood={mood} className="block size-full" />
      </div>
      <div className="absolute inset-y-4 left-4 flex w-[62%] flex-col">
        <Label>Match your mood</Label>
        <motion.b key={mood.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }} className="mt-0.5 block shrink-0 truncate font-display text-[21px] font-bold leading-[1.3] tracking-[-0.03em]">
          {mood.name}
        </motion.b>
        <div role="radiogroup" aria-label="Moods" className="-ml-[3px] mt-1 flex shrink-0">
          {MOODS.map((m) => (
            <button key={m.id} role="radio" aria-checked={m.id === mood.id} aria-label={m.name} title={m.name} onClick={() => pick(m)} className="group/dot grid h-6 min-w-0 max-w-6 flex-1 place-items-center rounded-full">
              <span
                className={cn("block rounded-full transition-[width,height,box-shadow] duration-200", m.id === mood.id ? "size-3.5 shadow-[0_0_0_2px_rgb(var(--tile-rgb)),0_0_0_4px_var(--color-ink)]" : "size-[11px] group-hover/dot:size-3.5")}
                style={{ background: `linear-gradient(135deg, ${m.colors[0]}, ${m.colors[2]})` }}
              />
            </button>
          ))}
        </div>
        <button onClick={() => void start(mood)} disabled={!!building} title="A mix from your songs, tuned by YouTube Music" className="chrome pressable mt-auto inline-flex h-9 items-center gap-2 self-start rounded-full px-4 text-[13px] font-bold disabled:cursor-default">
          {building ? <LoaderCircle className="size-4 animate-spin" /> : <Play className="size-3.5" fill="currentColor" strokeWidth={0} />}
          {building ? "Making it" : "Start mix"}
        </button>
      </div>
    </Tile>
  );
}
