import { useState } from "react";
import type { DailyMix, Track } from "@shared/types";
import { moodById, type Mood } from "@shared/moods";
import { artAt } from "@/lib/art";
import { cn } from "@/lib/cn";
import { MoodShard } from "./MoodPicker";

// The cover of a playlist made for you: its first song's picture, bathed in the light of its mood, with its name set
// large. A mood nothing is made of yet is the glossy shard in its colours over a dark plate. Both stay dark in both
// themes: they're pictures.

type Light = Mood["colors"];
/** songs new to you have no one mood: they're lit by the lava itself */
const LAVA: Light = ["#ffc58a", "#ff5f2e", "#7d1420"];

/** the first song's picture that's a real cover, before stills from videos, which are often blurred */
export function bestCover(tracks: Track[], used?: Set<string>): string | undefined {
  const pictures = tracks.flatMap((t) => (t.artwork && !used?.has(t.artwork) ? [t.artwork] : []));
  return pictures.find((p) => !p.includes("i.ytimg.com")) ?? pictures[0];
}

/** `live` floats the shard, for the one big cover on the mix's own page */
export function MixCover({ mix, className, live }: { mix: DailyMix; className?: string; live?: boolean }) {
  const mood = mix.mood ? moodById(mix.mood) : null;
  // one made by picking a mood is that mood's
  if (mood && mix.id.startsWith("mood-")) return <MoodCover mood={mood} className={className} live={live} />;
  return <LitCover name={mix.title} colors={mood?.colors ?? LAVA} art={bestCover(mix.tracks)} className={className} />;
}

const NAME = "absolute inset-x-[7cqw] bottom-[6cqw] text-balance font-display font-bold leading-[0.98] tracking-[-0.045em] text-snow";
/** big, and still whole words on two lines or three */
const nameSize = (name: string) => (Math.max(...name.split(/[\s-]/).map((w) => w.length)) > 8 || name.length > 16 ? "text-[12.5cqw]" : "text-[15cqw]");

/** a picture in the light of a mood */
export function LitCover({ name, colors, art, className }: { name: string; colors: Light; art?: string; className?: string }) {
  const [light, mid, deep] = colors;
  const [shown, setShown] = useState<string>();
  const src = art && artAt(art, 400);
  return (
    <div className={cn("@container relative isolate shrink-0 overflow-hidden bg-[#0b0a0c]", className)}>
      {src && (
        <img
          src={src}
          alt=""
          draggable={false}
          referrerPolicy="no-referrer"
          ref={(img) => {
            if (img?.complete && img.naturalWidth > 0 && shown !== src) setShown(src);
          }}
          onLoad={() => setShown(src)}
          className={cn("absolute inset-0 size-full object-cover transition-opacity duration-700", shown === src ? "opacity-100" : "opacity-0")}
        />
      )}
      {/* the mood's colours take over the picture's, then its light falls in from a corner, over a dark floor for the name */}
      <div className="absolute inset-0 mix-blend-color" style={{ background: `linear-gradient(200deg, ${mid}, ${deep})`, opacity: 0.82 }} />
      <div className="absolute inset-0" style={{ background: `radial-gradient(75% 60% at 100% 0%, ${light}66, transparent 70%), radial-gradient(90% 70% at 0% 100%, ${deep}d9, transparent 78%), linear-gradient(to top, rgb(0 0 0 / 0.78), rgb(0 0 0 / 0.12) 62%)` }} />
      <div className={cn(NAME, nameSize(name))}>{name}</div>
    </div>
  );
}

export function MoodCover({ mood, className, live }: { mood: Mood; className?: string; live?: boolean }) {
  const [light, mid, deep] = mood.colors;
  return (
    <div
      className={cn("@container relative isolate shrink-0 overflow-hidden bg-[#0b0a0c]", className)}
      style={{ backgroundImage: `radial-gradient(80% 70% at 82% 22%, ${mid}b3, transparent 70%), radial-gradient(70% 60% at 0% 100%, ${deep}cc, transparent 72%), radial-gradient(50% 40% at 100% 100%, ${light}40, transparent 70%)` }}
    >
      {/* floated on a <div>: a rotating <svg> repaints every frame */}
      <div className={cn("absolute right-[2cqw] top-[10cqw] size-[60cqw]", live && "animate-float")}>
        <MoodShard mood={mood} className="block size-full" />
      </div>
      <div className="absolute inset-0 bg-[linear-gradient(to_top,rgb(0_0_0/0.62),transparent_52%)]" />
      <div className={cn(NAME, "text-[15cqw]")}>{mood.name}</div>
    </div>
  );
}
